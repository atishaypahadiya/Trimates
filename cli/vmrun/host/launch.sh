#!/usr/bin/env bash
# One proving run: a git bundle, a recipe and an inspector in, a directory of
# JSON out, in a fresh Lima VM that is deleted afterwards. Takes no URL: the
# only target is the process the guest starts on its own loopback. Adapted
# from Erlang's E01 spike (vmrun/, branch e01-spike).
#
# Usage: launch.sh --bundle <file> --recipe <file> --tool <dir> --out <dir> [--cpus <n>] [--memory <GiB>] [--keep]
#
# 2 CPUs and 4 GiB unless told otherwise: a proving run sends a few hundred
# requests, not a load, so it does not need Erlang's 4 and 8.
#
# Exit codes: 0 the run finished (run.json says whether the app started and
# the probe ran); 75 the machine was not free; 2 bad usage; 3 the VM had host
# mounts, forwarded ports, or a wall that did not hold; anything else is a
# stage that failed.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
bundle='' recipe='' tool='' out='' cpus=2 memory=4 keep=false
while (( $# )); do
  case $1 in
    --bundle) bundle=$2; shift 2 ;;
    --recipe) recipe=$2; shift 2 ;;
    --tool) tool=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --cpus) cpus=$2; shift 2 ;;
    --memory) memory=$2; shift 2 ;;
    --keep) keep=true; shift ;;
    *) echo "launch: unknown argument $1" >&2; exit 2 ;;
  esac
done
[[ -f $bundle && -f $recipe && -d $tool && -n $out && $cpus =~ ^[0-9]+$ && $memory =~ ^[0-9]+$ ]] || { sed -n '7p' "$0" >&2; exit 2; }
git bundle verify -q "$bundle" 2>/dev/null || { echo "launch: $bundle is not a git bundle" >&2; exit 2; }

mkdir -p "$out"
out=$(cd "$out" && pwd)
name=trimates-$(date -u +%Y%m%dt%H%M%Sz)-$$
log=$out/launch.log
MAX_JSON_BYTES=$(( 5 * 1024 * 1024 ))

say() { echo "launch: $*" | tee -a "$log" >&2; }
guest() { limactl shell --workdir / "$name" sudo "$@"; }
# A stage's output is the project's install and build talking: kept to its
# first 2 MB on this Mac, printable text only, while the rest is still drained
# so the stage is not stopped by a full pipe.
LOG_CAP=$(( 2 * 1024 * 1024 ))
capped() { LC_ALL=C tr -cd '\11\12\40-\176' | { head -c "$LOG_CAP"; cat >/dev/null; } >>"$log"; }
stage() { guest /opt/vmrun/guest.sh "$1" 2>&1 | capped; return "${PIPESTATUS[0]}"; }

"$here/shared-machine.sh" "$name"

cleanup() {
  local code=$?
  if [[ $keep == true ]]; then
    say "kept $name (limactl delete -f $name when done)"
  elif limactl list -q 2>/dev/null | grep -qx "$name"; then
    limactl delete -f "$name" >>"$log" 2>&1 || say "could not delete $name"
  fi
  rm -f "$out/tool.tgz"
  exit "$code"
}
trap cleanup EXIT

sed -e "s/^cpus: CPUS$/cpus: $cpus/" -e "s/MEMORYGiB/${memory}GiB/" "$here/lima.yaml" > "$out/lima.yaml"
started=$(date +%s)
say "creating $name ($cpus CPUs, $memory GiB)"
limactl start --tty=false --name "$name" "$out/lima.yaml" >>"$log" 2>&1
boot_s=$(( $(date +%s) - started ))

mounts=$(limactl shell --workdir / "$name" findmnt -rn -t virtiofs,9p,fuse.sshfs -o TARGET || true)
[[ -z $mounts ]] || { say "the VM has host mounts: $mounts"; exit 3; }

# Lima's host agent forwards a guest port by listening on the host; with every
# port ignored, the only listener it may hold is ssh's.
agent=$(cat "${LIMA_HOME:-$HOME/.lima}/$name/ha.pid" 2>/dev/null || true)
ssh_port=$(limactl list --format '{{.SSHLocalPort}}' "$name")
if [[ -n $agent ]]; then
  listening=$(lsof -nP -a -p "$agent" -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n//p' | grep -v ":$ssh_port\$" || true)
  [[ -z $listening ]] || { say "the VM's host agent listens on: $listening"; exit 3; }
fi

limactl shell --workdir / "$name" sudo install -d -m 0755 /opt/vmrun
limactl shell --workdir / "$name" sudo install -d -m 0777 /opt/vmrun/in
limactl copy "$here/../guest/guest.sh" "$name:/opt/vmrun/in/guest.sh" >>"$log" 2>&1
limactl copy "$recipe" "$name:/opt/vmrun/in/recipe.json" >>"$log" 2>&1
guest install -m 0755 /opt/vmrun/in/guest.sh /opt/vmrun/guest.sh
guest install -m 0644 /opt/vmrun/in/recipe.json /opt/vmrun/recipe.json

say "provision"
stage provision

# The inspector goes in before any project code, without its own git history.
tar -czf "$out/tool.tgz" -C "$tool" --exclude .git --exclude node_modules/.cache .
limactl copy "$out/tool.tgz" "$name:/opt/vmrun/in/tool.tgz" >>"$log" 2>&1
guest install -m 0600 /opt/vmrun/in/tool.tgz /opt/vmrun/tool.tgz
stage tool

limactl copy "$bundle" "$name:/opt/vmrun/in/repo.bundle" >>"$log" 2>&1
guest install -m 0644 /opt/vmrun/in/repo.bundle /opt/vmrun/repo.bundle
guest rm -rf /opt/vmrun/in

say "install"
stage install

say "run"
stage run

# What comes back is data from a machine that ran someone's code: fixed
# names, a size cap, and it must parse. Nothing from it is executed.
for f in run.json probe.json egress.json; do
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
