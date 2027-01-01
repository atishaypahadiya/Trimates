# The wall on the Mac's side, for launch.sh. Lima's own process carries the VM's network, so what that process may not
# reach, nobody in the VM can, root included: the wall inside the VM holds only until someone is root there.

SANDBOX_EXEC=/usr/bin/sandbox-exec
RESOLV_CONF=/etc/resolv.conf
mac_stop() { say "the wall on this Mac: $*"; exit 4; }

# Seatbelt knows an address of this Mac only as localhost, which is each one it has, and can name no other address. The
# ssh port is the one way Lima reaches the VM.
# An IPv4 address of this Mac written as ::ffff:10.0.0.5 is no localhost to it, so IPv6 is shut whole: the VM's network
# has none, and Lima reaches the VM over 127.0.0.1. That stands first: in a fence with
# fewer rules, and with this one last, macOS 27 refused the ssh port too for about half of all numbers.
# Out of this Mac only 53 for names, 80 for Ubuntu's packages and 443: the VM's own proxy lets an install out to no other,
# and Lima sets the VM's clock itself. Without the two IPv6 rules before it, the rule for every port shut 53 and 443 too.
mac_fence() { # <ssh port> <Lima's folder>
  local lima=${2//\\/\\\\}
  cat <<FENCE
(version 1)
(allow default)
(deny network-outbound (remote tcp6 "*:*"))
(deny network-outbound (remote udp6 "*:*"))
(deny network-outbound (remote ip "*:*"))
(allow network-outbound (remote tcp4 "*:53"))
(allow network-outbound (remote tcp4 "*:80"))
(allow network-outbound (remote tcp4 "*:443"))
(allow network-outbound (remote udp4 "*:53"))
(deny network-outbound (remote ip "localhost:*"))
(deny network-outbound (remote unix-socket))
(allow network-outbound (literal "/private/var/run/mDNSResponder") (subpath "${lima//\"/\\\"}"))
(allow network-outbound (remote tcp4 "localhost:$1"))
FENCE
}

# The addresses of this Mac on which something answers at a port. Asked and not read from a list: lsof shows only the
# user's own programs, and netstat shows nothing when Node started the launcher. An address that holds only with its
# interface's name is left out, since the VM's network carries none.
mac_answering() { # <port>
  node -e '
const net = require("node:net"), port = Number(process.argv[1]);
const own = Object.values(require("node:os").networkInterfaces()).flat().filter((a) => !a.scopeid).map((a) => a.address);
const asks = [...new Set(["127.0.0.1", "::1", ...own])].map((host) => new Promise((ok) => net.connect({ port, host, timeout: 1000 }).on("connect", () => ok([host])).on("timeout", () => ok([])).on("error", () => ok([]))));
Promise.all(asks).then((all) => { console.log(["asked", ...all.flat()].join(" ")); process.exit(0); });' "$1" 2>/dev/null </dev/null 3<&-
}
# Below the numbers macOS hands out by itself, so that no program gets this one by chance while the VM runs.
mac_free_port() {
  local port n
  for (( n = 0; n < 20; n++ )); do
    port=$(( 20000 + RANDOM % 28000 ))
    if [[ $(mac_answering "$port") == asked ]]; then echo "$port"; return; fi
  done
  return 1
}
# Another program on the same number, on whichever address, could be reached from the VM.
mac_alone() { # <ssh port>
  local all
  all=$(mac_answering "$1" || true)
  [[ $all == asked* ]] || mac_stop "it could not be told who listens on this Mac, so the run was stopped"
  [[ $all == 'asked 127.0.0.1' ]] || mac_stop "another program on this Mac uses port $1, the VM's only way in, so the run was stopped; run again"
}

# A port on 127.0.0.1 that gives a random answer and nothing else. It ends by itself should nobody end it.
mac_canary() {
  local n
  rm -f "$out/canary"
  node -e '
const says = require("node:crypto").randomBytes(16).toString("hex");
const s = require("node:net").createServer((c) => c.on("error", () => {}).end(says)).listen(0, "127.0.0.1", () => console.log(s.address().port, says));
setTimeout(() => process.exit(), 60000);' >"$out/canary" 2>/dev/null </dev/null 3<&- &
  canary_pid=$!
  for (( n = 0; n < 100; n++ )); do [[ ! -s $out/canary ]] || break; sleep 0.05; done
  read -r canary_port canary_says <"$out/canary" || mac_stop "the test answer could not be put up on this Mac, so the run was stopped"
}
mac_canary_end() {
  [[ -n ${canary_pid:-} ]] || return 0
  kill "$canary_pid" 2>/dev/null || true
  wait "$canary_pid" 2>/dev/null || true
  canary_pid=
  rm -f "$out/canary"
}

# Tried before a VM is made. The answer must come outside the fence, or its silence inside would mean nothing.
mac_try() { # <ssh port>
  local tries outside inside
  tries='
const net = require("node:net"), [canary, ssh] = process.argv.slice(1).map(Number);
const ask = (port) => new Promise((ok) => { let got = ""; net.connect({ port, host: "127.0.0.1", timeout: 3000 }).on("data", (d) => (got += d)).on("end", () => ok(got)).on("timeout", () => ok("timeout")).on("error", (e) => ok(e.code)); });
// Nobody has 192.0.2.1, so nothing answers: a port that is shut refuses at once, and one that is let out stays silent.
const shut = (port) => new Promise((ok) => net.connect({ port, host: "192.0.2.1", timeout: 300 }).on("connect", () => ok(false)).on("timeout", () => ok(false)).on("error", (e) => ok(e.code === "EPERM")));
const names = () => new Promise((ok) => { const s = require("node:dgram").createSocket("udp4").on("error", (e) => ok(e.code === "EPERM")); s.connect(53, "192.0.2.1", (e) => ok(e?.code === "EPERM")); });
(async () => {
  const said = [await ask(canary), await ask(ssh)];
  if (process.argv[3]) { const [other, ...needed] = await Promise.all([shut(8080), shut(53), shut(80), shut(443), names()]); said.push(other ? "kept" : "out", needed.includes(true) ? "shut" : "open"); }
  console.log(...said); process.exit(0);
})();'
  outside=$(node -e "$tries" "$canary_port" "$1" 2>/dev/null </dev/null || true)
  [[ $outside == "$canary_says ECONNREFUSED" ]] || mac_stop "no VM was made: the fence that keeps a VM from this Mac could not be tried"
  inside=$("$SANDBOX_EXEC" -f "$out/fence.sb" node -e "$tries" "$canary_port" "$1" ports 2>/dev/null </dev/null || true)
  [[ -n $inside ]] || mac_stop "no VM was made: macOS's sandbox-exec did not start, and without it a VM could reach this Mac; run Trimates outside any other sandbox"
  [[ $inside != 'EPERM ECONNREFUSED kept shut' ]] || mac_stop "no VM was made: the fence round it also shut a port its install needs (53, 80 or 443); run again"
  [[ $inside == 'EPERM ECONNREFUSED kept open' ]] || mac_stop "no VM was made: the fence that keeps a VM from this Mac did not hold when it was tried"
}

# Whether a name server of this Mac is the Mac itself.
mac_own_resolver() {
  local own servers
  own=$(ifconfig 2>/dev/null | awk '$1 == "inet" || $1 == "inet6" { print $2 }' || true)
  servers=$({ scutil --dns 2>/dev/null | awk '/nameserver\[/ { print $3 }'; awk '$1 == "nameserver" { print $2 }' "$RESOLV_CONF" 2>/dev/null; } || true)
  awk 'NR == FNR { own[$1]; next } $1 ~ /^127\./ || $1 == "::1" || $1 in own { found = 1 } END { exit !found }' <(echo "$own") <(echo "$servers")
}

# As root in the VM, before its own wall goes up and before anything goes in.
mac_from_guest() { # <ssh port>
  local asks said
  asks='ssh=$1 canary=$2; shift 2
ask() { timeout 4 bash -c '\''exec 3<>"/dev/tcp/$0/$1" && head -c "$2" <&3'\'' "$@" 2>/dev/null | LC_ALL=C tr -cd "[:alnum:].-"; }
for host in "$@"; do echo "ssh $(ask "$host" "$ssh" 7)"; echo "mac $(ask "$host" "$canary" 32)"; done
if timeout 10 getent ahostsv4 ports.ubuntu.com >/dev/null; then echo "names yes"; else echo "names no"; fi'
  said=$(guest bash -c "$asks" _ "$1" "$canary_port" 192.168.5.2 host.lima.internal 2>/dev/null </dev/null || true)
  ! grep -qF "mac $canary_says" <<<"$said" || mac_stop "the VM could reach this Mac, so nothing of the project went in"
  # The same question to the one port that is open, so that a question nobody asked is not taken for a wall.
  grep -qx 'ssh SSH-2.0' <<<"$said" && grep -q '^names ' <<<"$said" || mac_stop "it could not be told whether the VM can reach this Mac, so nothing of the project went in"
  if grep -qx 'names no' <<<"$said" && mac_own_resolver; then
    mac_stop "the VM finds no names: this Mac's name server runs on the Mac itself, which a VM is kept from; choose another DNS server in System Settings > Network and run again"
  fi
}

# Before the VM is made. The ssh port is chosen here and not by Lima, since the fence has to name it. Without guestIP, the
# rule that ignores every port means 127.0.0.1 alone, and Lima opens on this Mac whatever port a program in the VM
# listens on at 0.0.0.0 (Lima 2.3.0, pkg/portfwd/forward.go).
mac_wall() { # <the run's lima.yaml>
  local lima=${LIMA_HOME:-$HOME/.lima}
  mac_ssh=$(mac_free_port) || mac_stop "no VM was made: no free port was found for it"
  awk -v port="$mac_ssh" '{ print } $0 == "ssh:" { print "  localPort: " port } $0 == "  - guestPortRange: [1, 65535]" { print "    guestIP: 0.0.0.0" }' "$1" >"$1.part"
  mv "$1.part" "$1"
  [[ -d $lima ]] || mkdir -p -m 700 "$lima"
  mac_fence "$mac_ssh" "$(cd "$lima" && pwd -P)" >"$out/fence.sb"
  mac_canary
  mac_try "$mac_ssh"
  mac_canary_end
}
mac_prove() { # <the VM's ssh port> <Lima's process>
  [[ $1 == "$mac_ssh" ]] || mac_stop "Lima gave the VM another port than the one it was told, so nothing of the project went in"
  mac_alone "$1"
  mac_canary
  mac_from_guest "$1"
  mac_canary_end
  mac_proved=$2
}
# Nothing of the project starts unless the process that was proved is still the one that carries the VM's network.
mac_still() {
  [[ -n ${mac_proved:-} && $mac_proved == "$(cat "${LIMA_HOME:-$HOME/.lima}/$name/ha.pid" 2>/dev/null)" ]] && kill -0 "$mac_proved" 2>/dev/null ||
    mac_stop "the fence that keeps the VM from this Mac is not there, so the project was not started"
  mac_alone "$mac_ssh"
}
