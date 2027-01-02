#!/usr/bin/env bash
# One proving run: a git bundle, a recipe and an inspector in, a directory of
# JSON out, in a fresh Lima VM that is deleted afterwards. Takes no URL: the
# only target is the process the guest starts on its own loopback. Adapted
# from Erlang's E01 spike (vmrun/, branch e01-spike).
#
# Usage: launch.sh --bundle <file> --recipe <file> --tool <dir> --out <dir> [--cpus <n>] [--memory <GiB>] [--keep] [--hold]
#
# 2 CPUs and 4 GiB unless told otherwise: a proving run sends a few hundred
# requests, not a load, so it does not need Erlang's 4 and 8.
#
# --hold: the recipe keeps the app up so that Trimates can read its pages, until a line comes on standard input or it ends.
# With a recipe that has tries it is kept up once more for each, and a line comes for each time.
#
# Exit codes: 0 the run finished (run.json says whether the app started and
# the probe ran); 75 the machine was not free; 2 bad usage; 3 the VM had host
# mounts, forwarded ports, or a wall that did not hold; 4 the wall on this Mac
# (mac-wall.sh) could not be put up or did not hold; anything else is a stage
# that failed.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
bundle='' recipe='' tool='' out='' cpus=2 memory=4 keep=false
hold=false
while (( $# )); do
  case $1 in
    --bundle) bundle=$2; shift 2 ;;
    --recipe) recipe=$2; shift 2 ;;
    --tool) tool=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --cpus) cpus=$2; shift 2 ;;
    --memory) memory=$2; shift 2 ;;
    --keep) keep=true; shift ;;
    --hold) hold=true; shift ;;
    *) echo "launch: unknown argument $1" >&2; exit 2 ;;
  esac
done
[[ -f $bundle && -f $recipe && -d $tool && -n $out && $cpus =~ ^[0-9]+$ && $memory =~ ^[0-9]+$ ]] || { sed -n '7p' "$0" >&2; exit 2; }
# Kept from every program started here, which would otherwise read it.
if [[ $hold == true ]]; then exec 3<&0 </dev/null; fi
# list-heads, not verify: verify reads whatever repository the runner was started in.
git bundle list-heads "$bundle" 2>/dev/null | grep -q ' HEAD$' || { echo "launch: $bundle is not a git bundle with a HEAD" >&2; exit 2; }

mkdir -p "$out"
out=$(cd "$out" && pwd)
name=trimates-$(date -u +%Y%m%dt%H%M%Sz)-$$
log=$out/launch.log
MAX_JSON_BYTES=$(( 5 * 1024 * 1024 ))

say() { echo "launch: $*" | tee -a "$log" >&2; }
# Lima's own words when it fails, its last error in the log, as printable text alone: the reason a VM could
# not be made is otherwise lost with the run's folder. Read only while the VM is being made: later the log
# holds the project's install output too, which must not pass for Lima's.
lima_said() { grep -E 'level=(fatal|error)' "$log" 2>/dev/null | tail -1 | sed -E 's/.*msg="?//; s/"?[[:space:]]*$//; s/\\"/"/g' | LC_ALL=C tr -cd '\40-\176' | cut -c1-300; }
guest() { limactl shell --workdir / "$name" sudo "$@"; }
# A stage's output is the project's install and build talking: kept to its
# first 2 MB on this Mac, printable text only, while the rest is still drained
# so the stage is not stopped by a full pipe.
LOG_CAP=$(( 2 * 1024 * 1024 ))
capped() { LC_ALL=C tr -cd '\11\12\40-\176' | { head -c "$LOG_CAP"; cat >/dev/null; } >>"$log"; }
stage() { guest /opt/vmrun/guest.sh "$1" 2>&1 | capped; return "${PIPESTATUS[0]}"; }
# The run stage, which also passes on the guest's lines saying the app is up, or its wall did not hold, or the app did not come up with one of the tries, or the probe or the project's checks have started, matched whole. The
# app's own output goes to its journal, not here; install's does come here, so only this stage says it.
said() { guest /opt/vmrun/guest.sh "$1" 2>&1 | tee >(grep --line-buffered -xE 'guest: stage (up|down|open|unsure|probe|count|checks)' | sed -u 's/^guest: stage /launch: /' >&2) | capped; return "${PIPESTATUS[0]}"; }

. "$here/mac-wall.sh"

bash "$here/shared-machine.sh" "$name"

cleanup() {
  local code=$? listed
  if [[ -n ${telling:-} ]]; then kill "$telling" 2>/dev/null || true; wait "$telling" 2>/dev/null || true; fi
  if [[ -n ${canary_pid:-} ]]; then kill "$canary_pid" 2>/dev/null || true; fi
  if [[ $keep == true ]]; then
    say "kept $name (limactl delete -f $name when done; started again by hand, it can reach this Mac)"
  # Read whole before it is searched: a grep that leaves at its match kills limactl in the middle of its list, which
  # pipefail takes for "not listed".
  elif ! listed=$(limactl list -q 2>/dev/null) || grep -qx "$name" <<<"$listed"; then
    limactl delete -f "$name" >>"$log" 2>&1 || say "could not delete $name"
  fi
  rm -f "$out/tool.tgz"
  exit "$code"
}
trap cleanup EXIT
# A stop from Trimates still deletes the VM: without these, bash dies of the
# signal and skips the EXIT trap.
trap 'exit 143' TERM
trap 'exit 130' INT
# Trimates ends its input with the line "done" however the look ends, and says "next" for each one before the last. An end without it means that Trimates itself was
# killed, and nobody would stop this run: the group is stopped as Trimates stops it, since bash runs a trap only once the
# program it waits for has ended. By /bin/kill: the one in macOS's bash leaves out the programs bash waits for.
if [[ $hold == true ]]; then
  ( while IFS= read -r line <&3 && [[ $line == next ]]; do guest touch /opt/vmrun/done; done
    if [[ ${line:-} == done ]]; then guest touch /opt/vmrun/done; else /bin/kill -TERM -- "-$$"; fi ) >>"$log" 2>&1 &
  telling=$!
fi

sed -e "s/^cpus: CPUS$/cpus: $cpus/" -e "s/MEMORYGiB/${memory}GiB/" "$here/lima.yaml" > "$out/lima.yaml"
mac_wall "$out/lima.yaml"
started=$(date +%s)
say "creating $name ($cpus CPUs, $memory GiB)"
"$SANDBOX_EXEC" -f "$out/fence.sb" limactl start --tty=false --name "$name" "$out/lima.yaml" >>"$log" 2>&1 || { said_lima=$(lima_said); say "Lima did not make the VM${said_lima:+: $said_lima}"; exit 1; }
boot_s=$(( $(date +%s) - started ))

# With how many mounts were read, so a check that failed is never read as none.
mounts=$(limactl shell --workdir / "$name" awk '$3 ~ /^(virtiofs|9p|fuse\.sshfs)$/ { print $2 } END { print "read " NR }' /proc/mounts || true)
[[ $mounts =~ (^|$'\n')read\ [1-9][0-9]*$ ]] || { say "the VM's mounts could not be read, so nothing of the project goes in"; exit 3; }
mounts=$(sed '$d' <<<"$mounts")
[[ -z $mounts ]] || { say "the VM has host mounts: $mounts"; exit 3; }

# Lima's host agent forwards a guest port by listening on the host; with every
# port ignored, the only listener it may hold is ssh's.
agent=$(cat "${LIMA_HOME:-$HOME/.lima}/$name/ha.pid" 2>/dev/null || true)
ssh_port=$(limactl list --format '{{.SSHLocalPort}}' "$name")
# Its ssh listener is always there, so a list without it was not read.
listening=''
[[ ! $agent =~ ^[0-9]+$ ]] || listening=$(lsof -nP -a -p "$agent" -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n//p' || true)
[[ $ssh_port =~ ^[0-9]+$ ]] && grep -q ":$ssh_port\$" <<<"$listening" || { say "the host agent's ports could not be read, so nothing of the project goes in"; exit 3; }
listening=$(grep -v ":$ssh_port\$" <<<"$listening" || true)
[[ -z $listening ]] || { say "the VM's host agent listens on: $listening"; exit 3; }
mac_prove "$ssh_port" "$agent"

limactl shell --workdir / "$name" sudo install -d -m 0755 /opt/vmrun
# Staged where only Lima's own user can write; root installs from there.
me=$(limactl shell --workdir / "$name" id -un)
limactl shell --workdir / "$name" sudo install -d -m 0700 -o "$me" /opt/vmrun/in
limactl copy "$here/../guest/guest.sh" "$name:/opt/vmrun/in/guest.sh" >>"$log" 2>&1
limactl copy "$here/../guest/control.mjs" "$name:/opt/vmrun/in/control.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/carry.mjs" "$name:/opt/vmrun/in/carry.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/tries.mjs" "$name:/opt/vmrun/in/tries.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/start.mjs" "$name:/opt/vmrun/in/start.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/addresses.mjs" "$name:/opt/vmrun/in/addresses.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/accounts.mjs" "$name:/opt/vmrun/in/accounts.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/count.mjs" "$name:/opt/vmrun/in/count.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/plan.mjs" "$name:/opt/vmrun/in/plan.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/restart.mjs" "$name:/opt/vmrun/in/restart.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/files.mjs" "$name:/opt/vmrun/in/files.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/forms.mjs" "$name:/opt/vmrun/in/forms.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/lasts.mjs" "$name:/opt/vmrun/in/lasts.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/hashes.mjs" "$name:/opt/vmrun/in/hashes.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/socket.mjs" "$name:/opt/vmrun/in/socket.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/mongo.mjs" "$name:/opt/vmrun/in/mongo.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/store.mjs" "$name:/opt/vmrun/in/store.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/mail.mjs" "$name:/opt/vmrun/in/mail.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/hide.mjs" "$name:/opt/vmrun/in/hide.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/reasons.mjs" "$name:/opt/vmrun/in/reasons.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/github.mjs" "$name:/opt/vmrun/in/github.mjs" >>"$log" 2>&1
limactl copy "$here/../guest/fonts.mjs" "$name:/opt/vmrun/in/fonts.mjs" >>"$log" 2>&1
limactl copy "$recipe" "$name:/opt/vmrun/in/recipe.json" >>"$log" 2>&1
guest install -m 0755 /opt/vmrun/in/guest.sh /opt/vmrun/guest.sh
guest install -m 0644 /opt/vmrun/in/control.mjs /opt/vmrun/control.mjs
guest install -m 0644 /opt/vmrun/in/carry.mjs /opt/vmrun/carry.mjs
guest install -m 0644 /opt/vmrun/in/tries.mjs /opt/vmrun/tries.mjs
guest install -m 0644 /opt/vmrun/in/start.mjs /opt/vmrun/start.mjs
guest install -m 0644 /opt/vmrun/in/addresses.mjs /opt/vmrun/addresses.mjs
guest install -m 0644 /opt/vmrun/in/accounts.mjs /opt/vmrun/accounts.mjs
guest install -m 0644 /opt/vmrun/in/count.mjs /opt/vmrun/count.mjs
guest install -m 0644 /opt/vmrun/in/plan.mjs /opt/vmrun/plan.mjs
guest install -m 0644 /opt/vmrun/in/restart.mjs /opt/vmrun/restart.mjs
guest install -m 0644 /opt/vmrun/in/files.mjs /opt/vmrun/files.mjs
guest install -m 0644 /opt/vmrun/in/forms.mjs /opt/vmrun/forms.mjs
guest install -m 0644 /opt/vmrun/in/lasts.mjs /opt/vmrun/lasts.mjs
guest install -m 0644 /opt/vmrun/in/hashes.mjs /opt/vmrun/hashes.mjs
guest install -m 0644 /opt/vmrun/in/socket.mjs /opt/vmrun/socket.mjs
guest install -m 0644 /opt/vmrun/in/mongo.mjs /opt/vmrun/mongo.mjs
guest install -m 0644 /opt/vmrun/in/store.mjs /opt/vmrun/store.mjs
guest install -m 0644 /opt/vmrun/in/mail.mjs /opt/vmrun/mail.mjs
guest install -m 0644 /opt/vmrun/in/hide.mjs /opt/vmrun/hide.mjs
guest install -m 0644 /opt/vmrun/in/reasons.mjs /opt/vmrun/reasons.mjs
guest install -m 0644 /opt/vmrun/in/github.mjs /opt/vmrun/github.mjs
guest install -m 0644 /opt/vmrun/in/fonts.mjs /opt/vmrun/fonts.mjs
guest install -m 0644 /opt/vmrun/in/recipe.json /opt/vmrun/recipe.json

say "provision"
stage provision

limactl copy "$bundle" "$name:/opt/vmrun/in/repo.bundle" >>"$log" 2>&1
guest install -m 0600 /opt/vmrun/in/repo.bundle /opt/vmrun/repo.bundle
# The staging folder is not root's, so it is gone before any project code runs.
guest rm -rf /opt/vmrun/in

mac_still
say "install"
stage install
stage seal

# The inspector goes in only after install, which may reach hosts the
# lockfile names, chosen by the project's author; the seal stage raises the
# run wall and ends what install started before it comes. Its own history and private notes stay on the Mac.
guest install -d -m 0700 -o "$me" /opt/vmrun/in
tar -czf "$out/tool.tgz" -C "$tool" --exclude ./.git --exclude ./private --exclude './.env*' --exclude ./node_modules/.cache .
limactl copy "$out/tool.tgz" "$name:/opt/vmrun/in/tool.tgz" >>"$log" 2>&1
guest install -m 0600 /opt/vmrun/in/tool.tgz /opt/vmrun/tool.tgz
guest rm -rf /opt/vmrun/in
stage tool

mac_still
say "run"
said run

# What comes back is data from a machine that ran someone's code: fixed
# names, a size cap, and it must parse. Nothing from it is executed.
for f in run.json probe.json egress.json control.json addresses.json plans.json count.json accounts.json last.json; do
  size=$(guest stat -c %s "/out/$f" 2>/dev/null || echo missing)
  [[ $size =~ ^[0-9]+$ ]] || { say "the guest wrote no $f"; exit 5; }
  (( size <= MAX_JSON_BYTES )) || { say "$f is $size bytes, over the cap"; exit 5; }
  limactl copy "$name:/out/$f" "$out/$f.part" >>"$log" 2>&1
  node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' "$out/$f.part" || { rm -f "$out/$f.part"; say "$f does not parse"; exit 5; }
  mv "$out/$f.part" "$out/$f"
done

disk_kb=$(du -sk "${LIMA_HOME:-$HOME/.lima}/$name" | cut -f1)
node -e '
const fs = require("node:fs");
const [file, launcher, name, boot, total, cpus, memory, digest, diskKb] = process.argv.slice(1);
fs.writeFileSync(file, JSON.stringify({ format: "trimates-vmrun-host/1", launcher, instance: name, cpus: Number(cpus), memoryGiB: Number(memory), image: digest, bootSeconds: Number(boot), totalSeconds: Number(total), instanceDiskKb: Number(diskKb), mounts: [], forwardedPorts: [] }, null, 2) + "\n");
' "$out/host.json" "lima $(limactl --version | awk '{ print $3 }')" "$name" "$boot_s" "$(( $(date +%s) - started ))" "$cpus" "$memory" \
  "$(awk -v a="$(uname -m | sed 's/arm64/aarch64/')" '$1 == "arch:" { arch = $2 } $1 == "digest:" && arch == a { gsub(/"/, "", $2); print $2 }' "$here/lima.yaml" | head -1)" "$disk_kb"
say "done: $out"
