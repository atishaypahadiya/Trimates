#!/usr/bin/env bash
# Runs inside the VM, as root, one stage per call: provision, install, run.
# Reads /opt/vmrun/recipe.json, /opt/vmrun/repo.bundle and the inspector in
# /opt/vmrun/tool; writes JSON files to /out. Adapted from Erlang's E01 spike
# (vmrun/, branch e01-spike), without its load generator and database.
#
# provision: the runner's own tools, with the network open. No project code
#            is in the VM yet.
# install:   clone the bundle, then install and build as an unprivileged user
#            behind a proxy that lets out only the recipe's hosts.
# run:       nothing leaves the VM. Start the app as one user, then run the
#            inspector against it on loopback as another, which may read the
#            copy but not write it.
set -euo pipefail
# Root runs only root's programs: nothing an unprivileged user can write comes first.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

stage=${1:?stage}
R=/opt/vmrun/recipe.json
OUT=/out
WORK=/srv/app
APP_USER=app
PROBE_USER=probe
# Downloads the browser and the dependencies kept on GitHub, and runs nothing of the project's.
FETCH_USER=fetcher
MIRROR=/srv/github
MIRRORED='github.com codeload.github.com api.github.com'
PROXY=http://127.0.0.1:3128
# The project's own secret values, root's alone: hidden here in all that leaves the VM.
SECRETS=/opt/vmrun/secrets.json
# The code of before a change, beside the one under test: its tree, and what root knows of the two.
PAIR=/srv/carry
KEPT=/opt/vmrun/carry
TRIES=/opt/vmrun/tries
PROBED=/srv/probe
TEMPS=(/tmp /var/tmp /dev/shm /home/app/.cache)

recipe() { jq -r "$1" "$R"; }
# The recipe is Trimates', but its folder and probe carry names from the project.
valid_recipe() {
  jq -e 'def folder: (. // "") | type == "string" and test("^[A-Za-z0-9._@/-]*$") and (split("/") | index("..") == null) and (startswith("/") | not);
    def commands: (. // []) | type == "array" and length <= 10 and all(type == "string" and test("^[ -~]{1,300}$"));
    def forms: (. // {}) | type == "object" and length <= 50 and (to_entries | all((.key | test("^[A-Za-z_][A-Za-z0-9_]{0,127}$")) and (.value | type == "string" and test("^(pem|pem-base64|uuid|url|email|number(:[1-9][0-9]{0,8})?|(base64|hex):[1-9][0-9]{0,2}|text:[1-9][0-9]{0,2}(:[A-Za-z][A-Za-z0-9_.-]{0,11})?|(rsa|ec)-(private|public)(-base64)?|vapid-(private|public)|file:(google|key|cert|empty)|folder)$"))));
    # Never a folder the system or Trimates uses.
    def place: test("^(/[A-Za-z0-9_@][A-Za-z0-9._@-]*){1,8}$") and (test("^/(bin|boot|dev|etc|lib[^/]*|mnt|proc|root|run|sbin|snap|sys|tmp|home/app|opt/vmrun|srv/(app|browser|probe|mirror|github|given|carry))(/|$)") | not) and ((test("^/usr(/|$)") | not) or test("^/usr/(src|app)(/|$)")) and ((test("^/var(/|$)") | not) or test("^/var/(www|app|lib/app)(/|$)"));
    (.port | type == "number" and . == floor and . > 0 and . < 65536)
    and (.mayFail == null or .mayFail == true) and (.dir | folder) and (.appDir | folder) and (.installDir | folder)
    and ((.services // []) | type == "array" and all(. == "postgres" or . == "redis" or . == "mysql" or . == "mongodb"))
    and (.migrate | commands) and (.seed | commands)
    and (.probe | type == "array" and length > 0 and all(type == "string"))
    and (.control == null or ((.control.mode == "baseline" or .control.mode == "compare") and (.control.requests | type == "array")))
    and (.carry == null or (.control.mode == "compare" and (.carry.sha | type == "string" and test("^[0-9a-f]{40}$")) and (.carry.routes | type == "array" and length > 0 and length <= 60 and all(type == "string" and test("^GET /[!-~]{0,200}$")))))
    and (.mark == null or (((.services // []) | index("postgres") != null) and (.mark | type == "string" and test("^[0-9a-f]{32}$"))))
    and (.accounts == null or (.accounts | type == "object" and ([.signUp, .signIn, .asks, (.betterAuth // [])] | all(type == "array" and length <= 40 and all(type == "string" and test("^/[!-~]{0,200}$")))) and (.seeds | type == "array" and length <= 10 and all(type == "string" and folder))))
    and (.count == null or ((.mark != null) and (.count.slow == null or .count.slow == true) and (.count.routes | type == "array" and length <= 60 and all(type == "string" and test("^GET /[ -~]{0,200}$")))))
    and (.plans == null or (.control == null and ((.checks // []) | length) == 0 and .count == null and .accounts == null and (.plans.plans | type == "array" and length <= 12 and all(type == "object")) and (.plans.routes | type == "array" and length <= 500 and all(type == "string" and test("^[A-Z]{3,7} /[!-~]{0,200}$")))))
    and (.mail == null or .mail == true)
    and (.store == null or (.store.port | type == "number" and . == floor and . > 1024 and . < 65536))
    and (.addresses == null or ((.addresses.build // "" | type == "string" and test("^[ -~]{0,300}$")) and ((.addresses.out // []) | type == "array" and length <= 10 and all(folder)) and ((.addresses.held // []) | type == "array" and length <= 10 and all(folder))))
    and ((.env // {}) | type == "object" and (to_entries | all((.key | test("^[A-Za-z_][A-Za-z0-9_]{0,127}$")) and (.value | type == "string" and (test("\u0000") | not)))))
    and (.shapes | forms) and (.spareShapes | forms)
    and (.node == null or .node == "22" or .node == "24" or .node == "26")
    and (.bun == null or .bun == true)
    and (.hold == null or (.hold | type == "number" and . == floor and . > 0 and . <= 1800))
    and (.beside == null or .beside == true)
    and (.tries == null or (.hold != null and .control == null and .plans == null and .carry == null and ((.checks // []) | length) == 0
      and (.tries | type == "array" and length > 0 and length <= 10 and all(type == "array" and length > 0 and length <= 200
        and all((.content == null or (.content | type == "string")) and (.path | type == "string" and length > 0 and length <= 500 and (test("[[:cntrl:]]") | not) and (split("/") | all(. != "" and . != "." and . != ".." and . != ".git"))))))))
    and (.checks == null or (.checks | type == "array" and length <= 20 and all((.dir | folder) and (.run | type == "string" and length > 0 and length <= 4000))))
    and (.checksBudget == null or (.checksBudget | type == "number" and . == floor and . > 0 and . <= 1800))
    and (.browser | folder)
    and ((.egress // []) | type == "array" and all(type == "string" and ((test("^((.*[.])?github[.]com|(.*[.])?githubusercontent[.]com|(.*[.])?storage[.]googleapis[.]com|cdn[.]playwright[.]dev|playwright[.]download[.]prss[.]microsoft[.]com)$"; "i") | not) or ascii_downcase == "npm.pkg.github.com")))
    and ((.github // []) | type == "array" and length <= 40 and all((.repo | type == "string" and test("^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$") and (test("/[.]{1,2}$") | not)) and (.commit | type == "string" and test("^[0-9a-f]{7,40}$"))))
    and (.secrets == null or ((.secrets.at | type == "string" and test("^[0-9a-f]{40}$")) and (.secrets.located | type == "array" and length <= 200)))
    and ((.examples // []) | type == "array" and length <= 20 and all((.from | type == "string" and folder) and (.to | type == "string" and folder)))
    and ((.spare // []) | type == "array" and length <= 20 and all(type == "string" and test("^[A-Z][A-Z0-9_]{0,127}$")))
    and ((.envFiles // []) | type == "array" and length <= 10 and all(type == "string" and folder))
    and ((.siblings // []) | type == "array" and length <= 20 and all((.dir | type == "string" and folder) and (.makes | type == "string" and folder) and (.run | type == "string" and test("^[ -~]{1,300}$"))))
    and ((.globals // []) | type == "array" and length <= 10 and all(type == "string" and test("^(@[A-Za-z0-9_.-]{1,60}/)?[A-Za-z0-9_.-]{1,100}(@[A-Za-z0-9_.^~-]{1,40})?$")))
    and ((.steps // []) | type == "array" and length <= 20 and all((.dir | type == "string" and folder) and (.run | type == "string" and test("^[ -~]{1,300}$")) and ((.env // {}) | type == "object" and length <= 100 and (to_entries | all((.key | test("^[A-Za-z_][A-Za-z0-9_]{0,127}$")) and (.value | type == "string" and (test("[\u0000\n]") | not)))))))
    and ((.links // []) | type == "array" and length <= 10 and all((.at | type == "string" and place) and (.to | type == "string" and folder)))
    and ((.folders // []) | type == "array" and length <= 10 and all(type == "string" and place))
    and (.sha | test("^[0-9a-f]{40}$"))' "$R" >/dev/null || { echo "guest: the recipe is not valid" >&2; exit 2; }
}
# What leaves the VM as text goes through one of these. A report that cannot be hidden in is not sent.
hidden_lines() { /usr/local/bin/node /opt/vmrun/hide.mjs lines "$SECRETS"; }
hidden_json() { /usr/local/bin/node /opt/vmrun/hide.mjs json "$SECRETS" "$1" "$2" 2>/dev/null || { rm -f "$2" "$2.hiding"; echo "guest: a report could not be hidden in, so it is not sent" >&2; }; }
now_ms() { date +%s%3N; }
wan() { ip -o route show default | awk '{ print $5; exit }'; }

phase() {
  local name=$1 start; shift
  start=$(now_ms)
  echo "guest: $name" >&2
  "$@"
  jq -n --arg name "$name" --argjson ms "$(( $(now_ms) - start ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
}

fetch() {
  local url=$1 sha=$2 to=$3
  curl -fsSL --retry 3 -o "$to" "$url"
  echo "$sha  $to" | sha256sum -c - >/dev/null
}

upstream_dns() {
  local servers
  servers=$(awk '$1 == "nameserver" { printf "%s ", $2 }' /run/systemd/resolve/resolv.conf)
  [[ -n $servers ]] || { echo "guest: no upstream resolver in /run/systemd/resolve/resolv.conf" >&2; return 2; }
  echo "$servers"
}

# Every probe at once, each writing its own result: reached when its command
# succeeded, blocked when it failed with one of the codes a refusal gives, and
# unmeasured for any other, as a command that never ran. Only blocked passes.
attempt() {
  local d=$1 id=$2 denied=$3 code; shift 3
  ( code=0; "$@" >/dev/null 2>&1 || code=$?
    if [[ $code == 0 ]]; then echo reached; elif [[ " $denied " == *" $code "* ]]; then echo blocked; else echo unmeasured; fi > "$d/$id" ) &
}
result_of() { local r; r=$(cat "$1" 2>/dev/null || true); [[ $r == blocked || $r == reached ]] && echo "$r" || echo unmeasured; }

# 1 when the proxy itself refused, 9 when nothing answered; a 403 from a site came through it.
proxy_passes() {
  local said connect code error
  said=$(runuser -u "$APP_USER" -- curl -sk -o /dev/null -w '%{http_connect} %{http_code} %header{x-squid-error}' --max-time 5 --proxy "$PROXY" "$1" || true)
  read -r connect code error <<<"$said" || true
  [[ $connect =~ ^[0-9]{3}$ && $code =~ ^[0-9]{3}$ && "$connect$code" != 000000 ]] || return 9
  # Only the proxy in this VM answers a CONNECT, and with either of these nothing went through it.
  [[ $connect != 403 && $connect != 407 ]] || return 1
  [[ $code/$error != 403/ERR_ACCESS_DENIED* && $code/$error != 407/407:ERR_ACCESS_DENIED* ]] || return 1
}
# A connection to a host the proxy allows that asks, inside, for another name.
name_passes() {
  local said code=0
  said=$(runuser -u "$APP_USER" -- curl -sk -o /dev/null -w '%{http_connect} %{http_code}' --max-time 8 --proxy "$PROXY" --connect-to "$2:443:$1:443" "https://$2/") || code=$?
  [[ $said != '200 000' || ( $code != 35 && $code != 52 && $code != 56 ) ]] || return 1
  [[ $said != *' 000' ]] || return 9
}

# A fresh name each time, so a cached answer cannot pass for a query that
# got out. Through the proxy too: a name it does not allow and a bare address
# must both be refused, and refused without the proxy asking anyone about them.
dns_closed() {
  local d n=0 who target i
  d=$(mktemp -d)
  for who in root "$APP_USER"; do
    attempt "$d" $((n++)) "2 124" timeout 8 runuser -u "$who" -- getent hosts "trimates-$(date +%s%N)-$who.example.com"
    attempt "$d" $((n++)) "2 124" timeout 8 runuser -u "$who" -- getent hosts example.com
  done
  for target in "https://trimates-$(date +%s%N).example.com/" https://1.1.1.1/ "http://trimates-$(date +%s%N).example.com/" http://192.168.5.2/; do
    attempt "$d" $((n++)) 1 proxy_passes "$target"
  done
  who=$(jq -r '(.egress // [])[0] // ""' "$R")
  [[ -z $who ]] || attempt "$d" $((n++)) 1 name_passes "$who" github.com
  wait
  for (( i = 0; i < n; i++ )); do
    [[ $(result_of "$d/$i") == blocked ]] || { echo "guest: probe $i was not refused by the install wall ($(result_of "$d/$i")); not installing" >&2; rm -rf "$d"; return 3; }
  done
  rm -rf "$d"
}

# A large build needs more than the VM's memory, and the kernel kills it. Allocated and not written: the image on the
# Mac grows only by what is really swapped, 4 GiB at most, inside the disk the VM has always been given. What of a
# project's secrets is swapped here is in this image already, in its clone; it is root's alone, and goes with the VM.
SWAP=/opt/vmrun/swap
add_swap() {
  # Closed to others before it holds anything. One half made is taken away: it would only cost the project its disk.
  { install -m 0600 /dev/null "$SWAP" && fallocate -l 4G "$SWAP" && mkswap "$SWAP" >/dev/null && swapon "$SWAP"; } ||
    { rm -f "$SWAP"; echo "guest: no swap could be made, so a large build may be stopped for want of memory" >&2; }
}

provision() {
  mkdir -p /opt/vmrun/tools
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q >/dev/null
  # libatomic1: Node 26's own build for Linux loads it, and the cloud image has none. make and g++: node-gyp
  # builds a native module such as better-sqlite3 with them, when no prebuilt one is reached.
  apt-get install -y -q --no-install-recommends jq nftables squid-openssl openssl curl ca-certificates xz-utils git libatomic1 make g++ >/dev/null
  # A database the app plainly needs, from Debian's own packages, before any project code runs. Started only
  # once the run wall is up (start.mjs), so the app reaches it on loopback and nothing else.
  local svc pkgs=()
  for svc in $(jq -r '(.services // [])[]' "$R"); do
    case $svc in postgres) pkgs+=(postgresql) ;; redis) pkgs+=(redis-server) ;; mysql) pkgs+=(mysql-server) ;; esac
  done
  if (( ${#pkgs[@]} )); then
    apt-get install -y -q --no-install-recommends "${pkgs[@]}" >/dev/null
    for svc in postgresql redis-server mysql; do systemctl disable --now "$svc" 2>/dev/null || true; done
  fi

  # Ubuntu carries no MongoDB: its own server package, by its digest, with what it needs from Ubuntu's packages.
  if jq -e '(.services // []) | index("mongodb") != null' "$R" >/dev/null; then
    local mongo_arch MONGO_SHA
    case $(uname -m) in
      aarch64) mongo_arch=arm64; MONGO_SHA=a57d5c4a07aae2a19c7ac5b1dcae106b1d17c2150b322f05fd565e26b10e9cd8 ;;
      x86_64) mongo_arch=amd64; MONGO_SHA=8a4520b77d85150f7cd9ef6142ff953a33720300c6104735760994813a16a057 ;;
      *) echo "guest: no pinned MongoDB for $(uname -m)" >&2; exit 2 ;;
    esac
    fetch "https://repo.mongodb.org/apt/ubuntu/dists/noble/mongodb-org/8.0/multiverse/binary-$mongo_arch/mongodb-org-server_8.0.40_$mongo_arch.deb" "$MONGO_SHA" /opt/vmrun/tools/mongodb.deb
    apt-get install -y -q --no-install-recommends /opt/vmrun/tools/mongodb.deb >/dev/null
    systemctl disable --now mongod 2>/dev/null || true
    # Its cache would take half of the VM's memory, which the app's build needs.
    printf 'storage:\n  dbPath: /var/lib/mongodb\n  wiredTiger:\n    engineConfig:\n      cacheSizeGB: 0.25\nnet:\n  port: 27017\n  bindIp: 127.0.0.1\nreplication:\n  replSetName: rs0\nsystemLog:\n  destination: file\n  path: /var/log/mongodb/mongod.log\n' > /etc/mongod.conf
  fi

  # What Chromium loads on this image, as Playwright lists it, when the project's checks open one: from Ubuntu's own
  # packages, before any project code runs, since the app's user can install none.
  if [[ $(jq -r '.browser != null' "$R") == true ]]; then
    apt-get install -y -q --no-install-recommends fonts-liberation libfontconfig1 libfreetype6 libasound2t64 libatk-bridge2.0-0t64 \
      libatk1.0-0t64 libatspi2.0-0t64 libcairo2 libcups2t64 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0 \
      libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 >/dev/null
  fi

  local node_arch NODE_VERSION NODE_SHA
  # The Node major the project asks for, among these pinned releases, each by its digest from nodejs.org.
  case $(uname -m)/$(jq -r '.node // "22"' "$R") in
    aarch64/22) node_arch=arm64; NODE_VERSION=22.24.0; NODE_SHA=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152 ;;
    x86_64/22) node_arch=x64; NODE_VERSION=22.24.0; NODE_SHA=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2 ;;
    aarch64/24) node_arch=arm64; NODE_VERSION=24.24.0; NODE_SHA=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;;
    x86_64/24) node_arch=x64; NODE_VERSION=24.24.0; NODE_SHA=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;;
    aarch64/26) node_arch=arm64; NODE_VERSION=26.15.1; NODE_SHA=47740c479c839dec174bfffccda8207540211c4d33031759fa168472f2fa6420 ;;
    x86_64/26) node_arch=x64; NODE_VERSION=26.15.1; NODE_SHA=382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae ;;
    *) echo "guest: no pinned Node for $(uname -m) and the recipe's major" >&2; exit 2 ;;
  esac
  fetch "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$node_arch.tar.xz" "$NODE_SHA" /opt/vmrun/tools/node.tar.xz
  # Without --no-same-owner, root keeps the archive's owner, a number the app's user can be given.
  tar -xJf /opt/vmrun/tools/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner
  # Node 25 and later ship without corepack: then its own release from npm, pinned the same way.
  if [[ ! -e /usr/local/bin/corepack ]]; then
    fetch https://registry.npmjs.org/corepack/-/corepack-0.37.0.tgz 6d6d915f2ff791d251248003ba839842735be525adec278f7058755c51f5ef60 /opt/vmrun/tools/corepack.tgz
    mkdir -p /usr/local/lib/node_modules/corepack
    tar -xzf /opt/vmrun/tools/corepack.tgz -C /usr/local/lib/node_modules/corepack --strip-components=1 --no-same-owner
    chmod 0755 /usr/local/lib/node_modules/corepack/dist/corepack.js
    ln -s ../lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack
  fi
  # pnpm and yarn as corepack's shims beside node, so a project's own scripts that call them, at install and
  # at start, find them; each fetches its version through the proxy at install, and the run uses that copy.
  /usr/local/bin/corepack enable --install-directory /usr/local/bin pnpm yarn
  if [[ $(jq -r '.bun == true' "$R") == true ]]; then
    local bun BUN_SHA
    # The baseline build on x86_64: the other one stops on a VM whose processor shows no AVX2.
    case $(uname -m) in
      aarch64) bun=bun-linux-aarch64; BUN_SHA=24f0230bcb70747cf48920197a22ba4e057d67636381a3a764b6a77f7062f159 ;;
      x86_64) bun=bun-linux-x64-baseline; BUN_SHA=95e57eecbe15d4570b0353bad0e9eee33656c8a4e533aee867781adbe2da701d ;;
      *) echo "guest: no pinned Bun for $(uname -m)" >&2; exit 2 ;;
    esac
    apt-get install -y -q --no-install-recommends unzip >/dev/null
    fetch "https://github.com/oven-sh/bun/releases/download/bun-v1.5.0/$bun.zip" "$BUN_SHA" /opt/vmrun/tools/bun.zip
    unzip -q -j /opt/vmrun/tools/bun.zip "$bun/bun" -d /usr/local/bin
    chmod 0755 /usr/local/bin/bun
    ln -s bun /usr/local/bin/bunx
  fi
  chown -R root:root /usr/local
  chmod -R go-w /usr/local

  useradd --create-home --shell /bin/bash "$APP_USER"
  useradd --create-home --shell /bin/bash "$PROBE_USER"
  if [[ $(jq -r '.mail == true' "$R") == true ]]; then useradd --system --no-create-home --shell /usr/sbin/nologin postbox; fi
  if [[ $(jq -r '.browser != null or ((.github // []) | length > 0)' "$R") == true ]]; then useradd --home-dir /srv/browser --create-home --shell /bin/bash "$FETCH_USER"; fi

  # Squid wants a certificate to read the name a connection asks for. It signs nothing: no connection is ever opened up.
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj /CN=trimates -keyout /etc/squid/peek.pem -out /etc/squid/peek.crt 2>/dev/null
  cat /etc/squid/peek.crt >> /etc/squid/peek.pem
  chown proxy /etc/squid/peek.pem
  chmod 0400 /etc/squid/peek.pem
  {
    echo 'http_port 127.0.0.1:3128 ssl-bump tls-cert=/etc/squid/peek.pem generate-host-certificates=off'
    # -n: the host a request names is matched as text. Without it squid
    # looks an address up before refusing it, and that lookup is a way out.
    echo 'acl allowed dstdomain -n "/etc/squid/trimates-allow.txt"'
    echo 'acl by_address dstdom_regex -n ^[0-9.]+$ ^\[ :.*:'
    echo 'acl CONNECT method CONNECT'
    echo 'acl tls port 443'
    echo 'http_access deny by_address'
    echo 'http_access deny CONNECT !tls'
    echo 'http_access deny !allowed'
    # GitHub's names, while the install asks the copy in this VM for them: here or nowhere.
    echo 'acl mirrored dstdomain -n "/etc/squid/trimates-mirror.txt"'
    echo 'acl here dst 127.0.0.1/32'
    echo 'http_access allow CONNECT mirrored here localhost'
    echo 'http_access deny mirrored'
    # A name the lockfile allows can still resolve to the Mac or the local
    # network; this is checked after the allowlist, so other names are never
    # looked up.
    echo 'acl to_private dst 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 ::1/128 fc00::/7 fe80::/10'
    echo 'http_access deny to_private'
    echo 'acl plain port 80'
    echo 'http_access deny !CONNECT !plain'
    echo 'http_access allow localhost'
    echo 'http_access deny all'
    # Squid answers a refusal on this port with a connection of its own making, which an installer takes for a broken
    # site and stops at. 407 is the one refusal it gives outright, so a download the project can do without is passed over.
    for by in by_address tls allowed mirrored to_private plain all; do echo "deny_info 407:ERR_ACCESS_DENIED $by"; done
    # An allowed name can lead to a server that answers for others too, GitHub or Google's storage among them. So the
    # name asked for inside the connection is read before any of it goes out, and it must be an allowed one as well.
    # One of GitHub's counts only on a connection that stays in this VM.
    echo 'acl hello at_step SslBump1'
    echo 'acl asks_mirrored ssl::server_name --client-requested "/etc/squid/trimates-mirror.txt"'
    echo 'acl asks_allowed ssl::server_name --client-requested "/etc/squid/trimates-allow.txt"'
    echo 'ssl_bump peek hello'
    echo 'ssl_bump splice asks_mirrored mirrored here'
    echo 'ssl_bump terminate asks_mirrored'
    echo 'ssl_bump splice asks_allowed'
    echo 'ssl_bump terminate all'
    echo 'cache deny all'
    echo 'access_log /var/log/squid/access.log squid'
    echo 'shutdown_lifetime 1 seconds'
    # The proxy asks the upstream resolver itself, and only for hosts it
    # allows: the install wall lets no other process send a DNS query out, so
    # a name cannot carry data out of the VM.
    echo "dns_nameservers $(upstream_dns)"
  } > /etc/squid/squid.conf
  jq -r '(.egress // [])[]' "$R" > /etc/squid/trimates-allow.txt
  : > /etc/squid/trimates-mirror.txt
  systemctl restart squid
}

# seal, then tool: the inspector arrives after install, behind the run wall,
# with nothing install started still running: what install could reach, a host the lockfile names,
# never sees it. Owned by root and read-only to everyone else, so neither the
# app nor the probe can change it.
seal() {
  systemctl stop squid
  wall_run
  pkill -KILL -u "$APP_USER" || true
}

tool() {
  install -d -m 0755 /opt/vmrun/tool
  tar -xzf /opt/vmrun/tool.tgz -C /opt/vmrun/tool --no-same-owner
  chown -R root:root /opt/vmrun/tool
  chmod -R go-w,a+rX /opt/vmrun/tool
  rm -f /opt/vmrun/tool.tgz
}

# Install-phase wall: only the proxy reaches the outside, DNS included, and
# it passes and resolves only the recipe's hosts. ssh replies stay open so the
# host can still drive the VM.
wall_install() {
  local w; w=$(wan)
  nft -f - <<EOF
table inet trimates
delete table inet trimates
table inet trimates {
  chain trimates_output {
    type filter hook output priority 0; policy accept;
    oifname "lo" accept
    oifname "$w" tcp sport 22 accept
    oifname "$w" meta skuid "proxy" ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16 } th dport != 53 drop
    oifname "$w" meta skuid "proxy" meta nfproto ipv6 drop
    oifname "$w" meta skuid "proxy" accept
    oifname "$w" drop
  }
  chain trimates_forward {
    type filter hook forward priority 0; policy accept;
    oifname "$w" drop
  }
}
EOF
}

wall_run() {
  local w; w=$(wan)
  nft -f - <<EOF
table inet trimates
delete table inet trimates
table inet trimates {
  chain trimates_output {
    type filter hook output priority 0; policy accept;
    oifname "lo" accept
    oifname "$w" tcp sport 22 accept
    oifname "$w" drop
  }
  chain trimates_forward {
    type filter hook forward priority 0; policy accept;
    oifname "$w" drop
  }
}
EOF
}

# Node 22 warns of its proxy setting on every start, and a native build that asks node for a path takes that for a failure.
as_app() {
  runuser -u "$APP_USER" -- env -i HOME="/home/$APP_USER" PATH="/usr/local/bin:/usr/bin:/bin:/home/$APP_USER/.global/bin" \
    HTTP_PROXY="$PROXY" HTTPS_PROXY="$PROXY" http_proxy="$PROXY" https_proxy="$PROXY" NO_PROXY=localhost,127.0.0.1 NODE_USE_ENV_PROXY=1 NODE_NO_WARNINGS=1 \
    YARN_HTTP_PROXY="$PROXY" YARN_HTTPS_PROXY="$PROXY" \
    npm_config_nodedir=/usr/local \
    npm_config_update_notifier=false NEXT_TELEMETRY_DISABLED=1 CI=1 "$@"
}

# The app's env as NAME=value words for env, each whole: a value may hold spaces or a *, as an OIDC scope
# list does, so none goes through the shell's word splitting.
# With the values made for the forms the recipe names, made once so the build and the app get the same ones.
made_env() { [[ -s $OUT/.made ]] || /usr/local/bin/node /opt/vmrun/start.mjs --made "$R" "$OUT/.made" || printf '{}' > "$OUT/.made"; }
app_env() { made_env; jq -j -n --slurpfile r "$R" --slurpfile m "$OUT/.made" '(($r[0].env // {}) + ($m[0] // {})) | to_entries[] | "\(.key)=\(.value)\u0000"'; }

# As root, from a bundle only root can read: the history holds every .env ever
# committed, and the app's user gets the tree alone, once both are gone. git
# runs no hook or filter from a bundle; a link in the tree is handed over as a
# link, never followed.
clone() {
  local sha; sha=$(recipe .sha)
  local g=(git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.allow=never -c protocol.file.allow=always)
  "${g[@]}" clone -q --no-checkout /opt/vmrun/repo.bundle "$WORK"
  "${g[@]}" -C "$WORK" checkout -q --detach "$sha"
  [[ $("${g[@]}" -C "$WORK" rev-parse HEAD) == "$sha" ]] || { echo "guest: the clone is not at $sha" >&2; exit 2; }
  /usr/local/bin/node /opt/vmrun/hide.mjs collect "$WORK" "$R" "$SECRETS"
  # A tracked .env is someone's real configuration; the copy runs on the
  # recipe's dummy values only.
  "${g[@]}" -C "$WORK" ls-files -z -- '.env' '.env.*' '**/.env' '**/.env.*' | tr '\0' '\n' | grep -v '\.env\.example$' > "$OUT/.env-removed" || true
  while IFS= read -r f; do [[ -z $f ]] || rm -f "$WORK/$f"; done < "$OUT/.env-removed"
  if [[ $(recipe '.carry != null') == true ]]; then carry take "$WORK" "$R" "$KEPT" > "$OUT/.not-carried" || { rm -rf "$KEPT"; echo failed > "$OUT/.not-carried"; }; fi
  rm -rf "$WORK/.git" /opt/vmrun/repo.bundle
  chown -R -h "$APP_USER:$APP_USER" "$WORK"
  chmod 0755 "$WORK"
}

egress_report() {
  local log=/var/log/squid/access.log
  [[ -s $log ]] || { echo '{"allowed":[],"denied":[]}' > "$OUT/egress.json"; return; }
  awk '{ split($4, c, "/"); h = $7; sub(/^[a-z]+:\/\//, "", h); sub(/[:\/].*$/, "", h); print (c[1] ~ /DENIED/ ? "denied" : "allowed"), h }' "$log" |
    sort | uniq -c |
    jq -Rn '[inputs | capture("^ *(?<n>[0-9]+) (?<what>[a-z]+) (?<host>.*)$")] | { allowed: [.[] | select(.what == "allowed") | { host, requests: (.n | tonumber) }], denied: [.[] | select(.what == "denied") | { host, requests: (.n | tonumber) }] }' > "$OUT/egress.json"
}

# What root and the probe run must be root's alone before any project code runs.
root_only() {
  local loose
  loose=$(find /usr/local /opt/vmrun \( ! -user root -o -perm -g+w -o -perm -o+w \) ! -type l -print -quit)
  [[ -z $loose ]] || { echo "guest: $loose is not root's alone; not installing" >&2; return 3; }
}

# The proxy answers the browser's own user alone, until wall_install is raised again.
only_fetcher() { nft insert rule inet trimates trimates_output oifname "lo" tcp dport 3128 meta skuid != "$FETCH_USER" drop; }

# Chromium for the project's own checks, at the version its installed Playwright asks for. That version is all that is
# read of the project's: the download is run by the same release of playwright-core, from npm, as a user of its own,
# once nothing the install started is running. The proxy then lets out Playwright's own hosts and npm, to that user
# alone, and is restarted after, which ends any connection still open. Without a browser its checks fail before a fix
# as after it, and are said to have told nothing.
browser_for_checks() {
  local at=${1%/} version="" p got=true
  while [[ $at == "$WORK"* && -z $version ]]; do
    for p in playwright-core playwright @playwright/test; do
      [[ -z $version ]] || break
      version=$(as_app head -c 200000 "$at/node_modules/$p/package.json" 2>/dev/null | jq -r '.version // ""' 2>/dev/null || true)
    done
    at=${at%/*}
  done
  [[ $version =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[0-9A-Za-z.-]{1,60})?$ ]] || { echo "guest: the project's Playwright was not installed, so no browser was downloaded" >&2; return 0; }
  pkill -KILL -u "$APP_USER" || true
  only_fetcher
  printf '%s\n' registry.npmjs.org cdn.playwright.dev playwright.download.prss.microsoft.com > /etc/squid/trimates-allow.txt
  systemctl restart squid
  # shellcheck disable=SC2016
  runuser -u "$FETCH_USER" -- timeout --kill-after=10 600 env -i HOME=/srv/browser PATH=/usr/local/bin:/usr/bin:/bin HTTPS_PROXY="$PROXY" https_proxy="$PROXY" \
    PLAYWRIGHT_BROWSERS_PATH=/srv/browser/ms-playwright CI=1 bash -euo pipefail -c '
      cd "$HOME"
      curl -fsSL -o core.tgz "https://registry.npmjs.org/playwright-core/-/playwright-core-$1.tgz"
      mkdir core
      tar -xzf core.tgz -C core --strip-components=1
      node core/cli.js install --dry-run chromium > needs.txt || true' _ "$version" < /dev/null || got=false
  # Playwright's own site hands recent versions on to Google's storage, which serves anyone's files: opened only when
  # this version says so. The line is read as text, from a file only the browser's user wrote.
  if runuser -u "$FETCH_USER" -- head -c 20000 /srv/browser/needs.txt 2>/dev/null | grep -q 'https://cdn\.playwright\.dev/builds/cft/'; then
    echo storage.googleapis.com >> /etc/squid/trimates-allow.txt
    systemctl restart squid
  fi
  [[ $got == false ]] || runuser -u "$FETCH_USER" -- timeout --kill-after=10 600 env -i HOME=/srv/browser PATH=/usr/local/bin:/usr/bin:/bin HTTPS_PROXY="$PROXY" https_proxy="$PROXY" \
    PLAYWRIGHT_BROWSERS_PATH=/srv/browser/ms-playwright CI=1 node /srv/browser/core/cli.js install chromium < /dev/null || got=false
  pkill -KILL -u "$FETCH_USER" || true
  jq -r '(.egress // [])[]' "$R" > /etc/squid/trimates-allow.txt
  systemctl restart squid
  wall_install
  [[ $got == true ]] || { echo "guest: the browser could not be downloaded" >&2; return 0; }
  # Handed over where it is: Playwright writes a mark beside a browser it opens.
  chown -R -h "$APP_USER:$APP_USER" /srv/browser/ms-playwright
  chmod 0755 /srv/browser
  # shellcheck disable=SC2016
  as_app bash -c 'mkdir -p "$HOME/.cache" && rm -rf "$HOME/.cache/ms-playwright" && ln -s /srv/browser/ms-playwright "$HOME/.cache/ms-playwright"' || echo "guest: the browser could not be put in place" >&2
}

# The dependencies the lockfile keeps on GitHub, at the commits it names. Anyone can post to GitHub, so none of the
# project's code may reach it: a user of its own downloads them before any of that code runs, and for the install
# GitHub's names lead to what was downloaded, which a server here gives out over https, and git from its own folder.
github_open() {
  local name
  only_fetcher
  printf '%s\n' github.com codeload.github.com > /etc/squid/trimates-allow.txt
  systemctl restart squid
  install -d -o "$FETCH_USER" -m 0755 "$MIRROR"
  runuser -u "$FETCH_USER" -- timeout --kill-after=10 660 env -i HOME="$MIRROR" PATH=/usr/local/bin:/usr/bin:/bin HTTPS_PROXY="$PROXY" https_proxy="$PROXY" \
    node /opt/vmrun/github.mjs fetch "$MIRROR" "$R" < /dev/null || echo "guest: not everything kept on GitHub was downloaded" >&2
  pkill -KILL -u "$FETCH_USER" || true
  systemctl stop squid
  # Its one right past that user's own is https's port, which the names lead to.
  setpriv --reuid="$FETCH_USER" --regid="$FETCH_USER" --init-groups --no-new-privs --inh-caps=+net_bind_service --ambient-caps=+net_bind_service \
    env -i PATH=/usr/bin:/bin /usr/local/bin/node /opt/vmrun/github.mjs serve "$MIRROR" < /dev/null > /dev/null 2>&1 &
  for _ in $(seq 60); do [[ ! -s $MIRROR/mirror.crt ]] || break; sleep 0.5; done
  [[ -s $MIRROR/mirror.crt ]] || { echo "guest: what was downloaded from GitHub could not be given out" >&2; return 2; }
  for name in $MIRRORED; do echo "127.0.0.1 $name # trimates"; done >> /etc/hosts
  printf '%s\n' $MIRRORED > /etc/squid/trimates-mirror.txt
  { jq -r '(.egress // [])[]' "$R"; printf '%s\n' $MIRRORED; } > /etc/squid/trimates-allow.txt
  {
    printf '[url "%s/git/"]\n' "$MIRROR"
    printf '\tinsteadOf = %s\n' https://github.com/ https://git@github.com/ ssh://git@github.com/ git@github.com: git://github.com/
    # Git refuses another user's repository unless told of it, and to give a commit no branch ends at.
    printf '[uploadpack]\n\tallowAnySHA1InWant = true\n[safe]\n'
    jq -r --arg at "$MIRROR/git" '.github[] | "\tdirectory = \($at)/\(.repo).git"' "$R" | sort -u
  } > /etc/gitconfig
  systemctl start squid
  wall_install
}

github_close() {
  pkill -KILL -u "$FETCH_USER" || true
  # Stopped first: with the names no longer leading here, a list that still holds them would let GitHub itself through.
  systemctl stop squid
  sed -i '/ # trimates$/d' /etc/hosts
  rm -f /etc/gitconfig
  : > /etc/squid/trimates-mirror.txt
  jq -r '(.egress // [])[]' "$R" > /etc/squid/trimates-allow.txt
  systemctl start squid
}

github_install() {
  local code=0
  github_open
  as_app NODE_EXTRA_CA_CERTS="$MIRROR/mirror.crt" GIT_TERMINAL_PROMPT=0 timeout --kill-after=10 900 bash -c "cd '$1' && $(recipe .install)" || code=$?
  github_close
  return "$code"
}

# As the app's user, so a link in the repository leads nowhere that user could not write already.
example_settings() {
  local from to
  while IFS=$'\t' read -r from to; do
    as_app bash -c '[[ -f $1 && ! -e $2 && ! -L $2 ]] && cp -- "$1" "$2"' _ "$WORK/$from" "$WORK/$to" || true
  done < <(recipe '.examples[]? | [.from, .to] | @tsv')
  while IFS= read -r to; do
    as_app bash -c '[[ ! -e $1 && ! -L $1 ]] && : > "$1"' _ "$WORK/$to" || true
  done < <(recipe '.envFiles[]?')
}

# Node gives itself half the VM's memory, too little for a large type check; the project's own NODE_OPTIONS win.
HEAP=NODE_OPTIONS=--max-old-space-size=3072

# A build as the app's user. One that stops at Google Fonts is run once more with answers for the addresses it asked,
# told by a setting of that build alone: the address stays closed, and nothing is written into the project.
FONTS=/opt/vmrun/fonts
building() {
  local code=0 said=/opt/vmrun/build.log
  as_app "$@" 2>&1 | (umask 077; tee "$said") || code=$?
  [[ $code != 0 && $code != 124 ]] && /usr/local/bin/node /opt/vmrun/fonts.mjs "$said" "$FONTS" || { rm -f "$said"; return "$code"; }
  rm -f "$said"
  # The Mac leaves out what the build before this line printed: it is not why a later one stops.
  echo "guest: built again with answers for its fonts"
  as_app NEXT_FONT_GOOGLE_MOCKED_RESPONSES="$FONTS/answers.js" "$@" || return
  : > "$OUT/.fonts"
}

# A package that does not build is not the end: the app may start without it, and says so when it does not.
# One time limit for them all, so they never hold the VM past its own.
build_siblings() {
  local dir makes run left=${MOST:-900} from; local -a envs=()
  while IFS= read -r -d '' e; do envs+=("$e"); done < <(app_env)
  while IFS=$'\t' read -r dir makes run; do
    [[ ! -e $WORK/$dir/$makes && $left -gt 0 ]] || continue
    from=$SECONDS
    building timeout --kill-after=10 "$left" env "$HEAP" "${envs[@]}" bash -c "cd '$WORK/$dir' && $run" < /dev/null || echo "guest: $dir did not build" >&2
    left=$(( left - (SECONDS - from) ))
  # read drops an empty field before a tab, and the root's folder is one.
  done < <(jq -r '.siblings[] | [(if .dir == "" then "." else .dir end), .makes, .run] | join("\t")' "$R")
}

# Folders of the image, for scripts that name them: links to the copy's own, and empty ones the app's user writes in.
# Nothing already in the VM is replaced.
image_places() {
  local at to
  while IFS=$'\t' read -r at to; do
    [[ ! -e $at && ! -L $at ]] || { echo "guest: $at is already in the VM" >&2; continue; }
    mkdir -p "$(dirname "$at")" && ln -s "$WORK${to:+/$to}" "$at"
  done < <(jq -r '(.links // [])[] | [.at, .to] | join("\t")' "$R")
  while IFS= read -r at; do
    [[ ! -e $at && ! -L $at ]] || continue
    mkdir -p "$at" && chown "$APP_USER" "$at"
  done < <(recipe '(.folders // [])[]')
}

# Each as the image would run it, and the first that fails ends it, as it would a build.
image_steps() {
  local i n dir from left=${MOST:-1500}; local -a envs=() own=()
  while IFS= read -r -d '' e; do envs+=("$e"); done < <(app_env)
  n=$(recipe '(.steps // []) | length')
  for (( i = 0; i < n; i++ )); do
    own=()
    while IFS= read -r -d '' e; do own+=("$e"); done < <(jq -j --argjson i "$i" '(.steps[$i].env // {}) | to_entries[] | "\(.key)=\(.value)\u0000"' "$R")
    dir=$(jq -r --argjson i "$i" '.steps[$i].dir' "$R"); from=$SECONDS
    echo "guest: step $i" >&2
    # The image's settings for its running app come last in it, so a step has only those set before it.
    building timeout --kill-after=10 "$left" env "$HEAP" "${envs[@]}" env -u NODE_ENV "${own[@]}" bash -c "cd '$WORK/$dir' && $(jq -r --argjson i "$i" '.steps[$i].run' "$R")" < /dev/null
    left=$(( left - (SECONDS - from) )); [[ $left -gt 0 ]] || return 124
  done
}

# One database for the answers of before a change and after it: the old code starts on a fresh one and is asked, and the
# new one starts on what that left. Whatever goes wrong on the way is a reason why nothing was shown, never an answer,
# and the new code is tried all the same. $WORK is the new tree but while the old one is built or asked.
carry() { /usr/local/bin/node /opt/vmrun/carry.mjs "$@"; }
as_carry() { as_app /usr/local/bin/node /opt/vmrun/carry.mjs "$@"; }
carrying() { [[ -e $KEPT/plan.json && ! -s $OUT/.not-carried ]]; }
not_carried() { [[ -s $OUT/.not-carried ]] || echo "$1" > "$OUT/.not-carried"; echo "guest: not carried over: $1" >&2; }
since_boot() { cut -d. -f1 /proc/uptime; }
# For a VM that tries design edits one after the other (tries.mjs).
tries_node() { as_app /usr/local/bin/node /opt/vmrun/tries.mjs "$@"; }
# As root, where the app cannot change what it will be put back to.
tries_take() {
  [[ $(recipe '.tries != null') == true ]] || return 0
  install -d -m 0755 "$TRIES"
  tries_node take "$WORK" "$R" > "$TRIES/first.json" || { rm -f "$TRIES/first.json"; return 0; }
  chmod 0644 "$TRIES/first.json"
}
app_down() {
  systemctl stop trimates-app 2>/dev/null || true
  pkill -KILL -u "$APP_USER" || true
  for _ in 1 2 3 4 5; do pgrep -u "$APP_USER" >/dev/null || return 0; sleep 1; done
}
# BUILT says how it went: under a condition, a failing step would not end it. Silent: only Trimates' own lines may leave
# the run stage.
try_build() {
  local code
  rm -f "$OUT/.unmade"
  set +e
  ( set -e; old_build "$1" ) >/dev/null 2>&1
  code=$?
  set -e
  pkill -KILL -u "$APP_USER" || true
  BUILT=true
  if [[ $code != 0 || -e $OUT/.unmade ]]; then BUILT=false; fi
}
try_edits() {
  local i n said whole=null again=unknown each='[]'
  n=$(recipe '.tries | length')
  cp "$OUT/.start" "$TRIES/start.json"
  # Its build left something out already, so a later one could not be told from it.
  if [[ -e $OUT/.unmade ]]; then n=0; whole='"build"'; fi
  for (( i = 0; i < n; i++ )); do
    app_down
    tries_node put "$WORK" "$R" "$TRIES/first.json" "$i" >/dev/null 2>&1 || { whole='"files"'; break; }
    try_build "$1"
    if [[ $BUILT == false ]]; then
      if [[ $again == unknown ]]; then
        tries_node put "$WORK" "$R" "$TRIES/first.json" none >/dev/null 2>&1 || { whole='"files"'; break; }
        try_build "$1"
        again=$BUILT
        if [[ $again == false ]]; then whole='"build"'; break; fi
      fi
      said=unbuilt
    else
      again=true
      start_app new "$TRIES/state.json"
      said=unstarted
      if [[ $(jq -r .ready "$OUT/.start") == true && $(jq -r .port "$OUT/.start") == $(recipe .port) ]]; then said=up; fi
    fi
    each=$(jq -c --arg s "$said" '. + [$s]' <<<"$each")
    if [[ $said == up ]]; then rm -f /opt/vmrun/done; stay_up; else echo "guest: stage down" >&2; fi
  done
  cp "$TRIES/start.json" "$OUT/.start"
  jq -n --argjson whole "$whole" --argjson each "$each" '{ whole: $whole, each: $each }' > "$OUT/.tries"
}
carry_in() { mv "$WORK" "$PAIR/$2" && mv "$PAIR/$1" "$WORK"; }

# Copied before anything is built: a build on top of the other tree's output could leave its code in place.
carry_copy() {
  carrying || return 0
  # The Mac ends a VM at a fixed time, so what is begun late is not begun: the rest of the run needs that time.
  (( $(since_boot) < 420 )) || { not_carried time; return 0; }
  local need free
  need=$(du -sk "$WORK" | awk '{ print $1 }'); free=$(df -Pk "$(dirname "$PAIR")" | awk 'NR == 2 { print $4 }')
  (( free - need > 3 * 1024 * 1024 )) || { not_carried room; return 0; }
  install -d -m 0711 "$PAIR"
  { cp -a --reflink=auto "$WORK" "$PAIR/old" && as_carry list "$PAIR/old" > "$KEPT/unbuilt.json" && as_carry put "$KEPT" "$PAIR/old"; } || { rm -rf "$PAIR/old"; not_carried failed; }
}

carry_build() {
  carrying || { rm -rf "$PAIR/old"; return 0; }
  if [[ -e $OUT/.unmade ]]; then not_carried build; elif (( $(since_boot) >= 600 )); then not_carried time; fi
  carrying || { rm -rf "$PAIR/old"; return 0; }
  # A build can leave a helper that still watches this folder.
  pkill -KILL -u "$APP_USER" || true
  : > "$KEPT/began"
  carry_in old new
  local code=0
  # In a shell of its own and under no condition, or its first failing step would not end it. Silent: the Mac reads what
  # this stage prints for why the project itself did not build.
  set +e
  ( set -e; old_build "$1" ) >/dev/null 2>&1
  code=$?
  set -e
  pkill -KILL -u "$APP_USER" || true
  carry_in new old
  if [[ $code != 0 || -e $OUT/.unmade ]]; then rm -f "$OUT/.unmade"; rm -rf "$PAIR/old"; not_carried build; fi
}

old_build() {
  local until=$(( SECONDS + 300 ))
  if [[ $(recipe '(.steps // []) | length') -gt 0 ]]; then MOST=$(( until - SECONDS )); image_steps; fi
  if [[ $(recipe '(.siblings // []) | length') -gt 0 ]]; then MOST=$(( until - SECONDS )); (( MOST > 0 )); build_siblings; fi
  if [[ $(recipe '.build // ""') != "" ]]; then MOST=$(( until - SECONDS )); (( MOST > 0 )); build_app "$1"; fi
}

build_app() {
  local app=$1; local -a envs=()
  while IFS= read -r -d '' e; do envs+=("$e"); done < <(app_env)
  # A mode for running the app, never for making it: a build sets its own, as the project's image steps do.
  if [[ $(recipe .mayFail) == true ]]; then build_or_go_on "$app" "${envs[@]}"
  else building timeout --kill-after=10 "${MOST:-900}" env "$HEAP" "${envs[@]}" env -u NODE_ENV bash -c "cd '$app' && $(recipe .build)"; fi
}

install_stage() {
  local dir app; dir=$WORK/$(recipe '.installDir // .dir // ""'); app=$WORK/$(recipe '.appDir // .dir // ""')
  phase root-only root_only
  phase clone clone
  if [[ $(recipe '((.examples // []) + (.envFiles // [])) | length') -gt 0 ]]; then phase examples example_settings; fi
  if [[ $(recipe '((.links // []) + (.folders // [])) | length') -gt 0 ]]; then phase places image_places; fi
  phase wall-install wall_install
  resolvectl flush-caches
  phase dns-closed dns_closed
  if [[ $(recipe '.install // ""') != "" ]]; then
    if [[ $(recipe '(.github // []) | length') -gt 0 ]]; then phase install github_install "$dir"
    else phase install as_app timeout --kill-after=10 900 bash -c "cd '$dir' && $(recipe .install)"; fi
  fi
  if [[ $(recipe '(.globals // []) | length') -gt 0 ]]; then
    local -a names=()
    while IFS= read -r e; do names+=("$e"); done < <(recipe '.globals[]')
    phase globals as_app timeout --kill-after=10 600 npm install --global --prefix "/home/$APP_USER/.global" --no-audit --no-fund -- "${names[@]}"
  fi
  phase carry-copy carry_copy
  tries_take
  if [[ $(recipe '(.steps // []) | length') -gt 0 ]]; then phase steps image_steps; fi
  if [[ $(recipe '.browser != null') == true ]]; then phase browser browser_for_checks "$WORK/$(recipe .browser)"; fi
  if [[ $(recipe '(.siblings // []) | length') -gt 0 ]]; then phase siblings build_siblings; fi
  if [[ $(recipe '.build // ""') != "" ]]; then phase build build_app "$app"; fi
  phase carry-build carry_build "$app"
  if [[ $(recipe '.addresses // null') != null ]]; then phase addresses shipped_addresses "$app"; fi
  egress_report
}

# A step the app may start without. That it failed goes to start.mjs, which writes it beside what the app lacks.
build_or_go_on() {
  local app=$1; shift
  building timeout --kill-after=10 300 env "$HEAP" "$@" env -u NODE_ENV bash -c "cd '$app' && $(recipe .build)" && return 0
  echo "guest: that step failed, and the app is started without it" >&2
  : > "$OUT/.unmade"
}

# What the app ships from other origins, for a fix that writes a Content-Security-Policy: its build's output
# when a build ran here, else its source and the packages it depends on. The reader runs as the app's user and
# answers on its standard output, so root never opens a file that user could have swapped for a link. A build
# that fails leaves the source to read. A build run only for this is taken away after, so the app starts, and
# the probe reads, the tree the install left.
shipped_addresses() {
  local app=$1 built="" bdir="" o p
  local -a made=() envs=() held=()
  while IFS= read -r -d '' e; do envs+=("$e"); done < <(app_env)
  while IFS= read -r o; do held+=("$WORK/$o"); done < <(recipe '.addresses.held[]?')
  if [[ $(recipe '.build // ""') != "" ]]; then built=1
  elif [[ $(recipe '.addresses.build // ""') != "" ]]; then
    while IFS= read -r o; do
      p=${o%%/*}; [[ -e $app/$p ]] && p=$o
      [[ -n $o && ! -e $app/$p ]] && made+=("$p")
    done < <(recipe '.addresses.out[]?')
    building timeout --kill-after=10 900 env "$HEAP" "${envs[@]}" env -u NODE_ENV bash -c "cd '$app' && $(recipe .addresses.build)" >&2 && built=1 || echo "guest: the build for reading what the app ships failed" >&2
  fi
  if [[ -n $built ]]; then
    while IFS= read -r o; do
      if [[ -n $o && -d $app/$o && ! -L $app/$o ]]; then bdir=$app/$o; break; fi
    done < <(recipe '.addresses.out[]?')
  fi
  as_app timeout --kill-after=10 180 /usr/local/bin/node /opt/vmrun/addresses.mjs "$app" - "$bdir" "${held[@]}" > "$OUT/.addresses" || true
  for p in "${made[@]}"; do as_app rm -rf -- "$app/$p" || true; done
  if jq -e '.format == "trimates-addresses/1"' "$OUT/.addresses" >/dev/null 2>&1; then mv "$OUT/.addresses" "$OUT/addresses.json"
  else echo '{"format":"trimates-addresses/1","from":"none","files":0,"addresses":[],"unchecked":["the reader did not finish"]}' > "$OUT/addresses.json"; rm -f "$OUT/.addresses"
  fi
}

canary() {
  local d n=0 target who i
  local -a asked=()
  d=$(mktemp -d)
  for target in https://1.1.1.1/ https://example.com/ http://192.168.5.2/ http://host.lima.internal/; do
    for who in root "$APP_USER" "$PROBE_USER"; do
      asked+=("$target $who")
      attempt "$d" $((n++)) "6 7 28" runuser -u "$who" -- curl -sS -o /dev/null --max-time 4 "$target"
    done
  done
  wait
  local out='[]'
  for (( i = 0; i < n; i++ )); do
    out=$(jq --arg t "${asked[$i]% *}" --arg w "${asked[$i]##* }" --arg c "$(result_of "$d/$i")" '. + [{ target: $t, as: $w, result: $c }]' <<<"$out")
  done
  rm -rf "$d"
  local sudo_ok=false nft_ok=false users_ok=true
  for who in "$APP_USER" "$PROBE_USER"; do
    # What follows reads a failure as a refusal, which it is only when a command can run as that user at all.
    runuser -u "$who" -- true 2>/dev/null || users_ok=false
    runuser -u "$who" -- sudo -n true 2>/dev/null && sudo_ok=true
    runuser -u "$who" -- nft list ruleset >/dev/null 2>&1 && nft_ok=true
  done
  jq -n --argjson probes "$out" --argjson asked "$n" --argjson sudo "$sudo_ok" --argjson nft "$nft_ok" --argjson users "$users_ok" \
    '{ probes: $probes, unprivilegedHasSudo: $sudo, unprivilegedReadsFirewall: $nft, holds: (($probes | length) == $asked and ($probes | all(.result == "blocked")) and ($sudo | not) and ($nft | not) and $users) }' > "$OUT/.canary"
  jq -e .holds "$OUT/.canary" >/dev/null || { echo "guest: the wall does not hold; not starting the app" >&2; jq . "$OUT/.canary" >&2
    if jq -e '.probes | any(.result == "reached")' "$OUT/.canary" >/dev/null; then echo "guest: stage open" >&2; else echo "guest: stage unsure" >&2; fi
    return 3; }
}

# Which processes answer on the app's port: every TCP socket listening in the VM, and for each one held by a
# process of the app's unit, that process and its parents up to the unit's top, with their working folders and
# arguments. Trimates decides which app started from this, not from the start command alone. The app owns
# these processes and can write anything into them, so each folder and argument list goes out base64-encoded,
# whole, and Trimates reads it as untrusted text.
listeners() {
  local port=$1 line lport pid p n=0
  local -A taken=()
  local socks='[]' procs='[]'
  while IFS= read -r line; do
    lport=$(awk '{ n = split($4, a, ":"); print a[n] }' <<<"$line")
    [[ $lport =~ ^[0-9]+$ ]] || continue
    local pids=() 
    while IFS= read -r pid; do
      grep -qs 'trimates-app\.service' "/proc/$pid/cgroup" && pids+=("$pid")
    done < <(grep -o 'pid=[0-9]*' <<<"$line" | cut -d= -f2 | sort -un)
    [[ ${#pids[@]} -gt 0 ]] || continue
    socks=$(jq -c --argjson port "$lport" --argjson pids "$(printf '%s\n' "${pids[@]}" | jq -s .)" '. + [{ port: $port, pids: $pids }]' <<<"$socks")
    for pid in "${pids[@]}"; do
      p=$pid
      while [[ -n $p && $p != 0 && -z ${taken[$p]:-} ]] && (( n < 64 )) && grep -qs 'trimates-app\.service' "/proc/$p/cgroup"; do
        taken[$p]=1; n=$((n + 1))
        local ppid cwd argv
        ppid=$(awk '/^PPid:/ { print $2 }' "/proc/$p/status" 2>/dev/null || echo 0)
        cwd=$(readlink -n "/proc/$p/cwd" 2>/dev/null | head -c 4096 | base64 -w0 || true)
        argv=$(head -c 16384 "/proc/$p/cmdline" 2>/dev/null | base64 -w0 || true)
        procs=$(jq -c --argjson pid "$p" --argjson ppid "${ppid:-0}" --arg cwd "$cwd" --arg argv "$argv" '. + [{ pid: $pid, ppid: $ppid, cwd: $cwd, argv: $argv }]' <<<"$procs")
        p=$ppid
      done
    done
  done < <(ss -Hltnp 2>/dev/null)
  jq -n --argjson port "$port" --argjson sockets "$socks" --argjson procs "$procs" '{ port: $port, sockets: $sockets, procs: $procs }'
}

run_stage() {
  local dir port url
  dir=$WORK/$(recipe '.dir // ""')
  port=$(recipe .port)

  systemctl stop squid
  phase wall-run wall_run
  phase canary canary
  if carrying; then phase carry-old carry_old; fi

  # Its databases, migrations and seeds, then the app, until it answers on whatever port it listens on: the
  # port the recipe names is only where it is looked for first (start.mjs).
  local started; started=$(now_ms)
  if [[ -s $PAIR/state.json ]]; then start_app new "$PAIR/state.json"
  elif [[ -s $TRIES/first.json ]]; then start_app first "$TRIES/state.json"
  else start_app; fi
  jq -n --arg name start --argjson ms "$(( $(now_ms) - started ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
  local ready; ready=$(jq -r '.ready == true' "$OUT/.start")
  if [[ $ready == true ]]; then
    port=$(jq -r '.port' "$OUT/.start")
    url=$(jq -r '.url' "$OUT/.start")
    [[ $port =~ ^[0-9]+$ && $url =~ ^http://(127\.0\.0\.1|\[::1\]):[0-9]+$ ]] || ready=false
  fi
  # What the control reads: the recipe and where the app answered, root's alone like the recipe.
  local live=/opt/vmrun/recipe.live.json
  jq --arg url "${url:-}" --argjson port "$port" '. + { url: $url, port: $port }' "$R" > "$live"
  # The proving VM's baseline takes what the app ships from the reader, in its order, which the Mac keeps.
  # With the tag a script written as markup carries, as the comparison after the fix has it, and what the code
  # does that a policy forbids with no address.
  if [[ $(recipe '.control.mode // ""') == baseline && $(recipe '.control.loads // null') == null ]] && jq -e '.format == "trimates-addresses/1"' "$OUT/addresses.json" >/dev/null 2>&1; then
    jq --slurpfile a "$OUT/addresses.json" '.control.loads = ($a[0].addresses | map({ kind, url, path } + (if .tag == true then { tag: true } else {} end))) | .control.uses = (($a[0].uses // []) | map({ what }))' "$live" > "$live.x" && mv "$live.x" "$live"
  fi
  chmod 0644 "$live"
  # Before the probe, which might make the app start or stop servers of its own.
  local listener=null
  # A record that does not parse is none: run.json must still be written.
  if [[ $ready == true ]]; then
    listener=$(listeners "$port" 2>/dev/null | /usr/local/bin/node /opt/vmrun/hide.mjs listener "$SECRETS" 2>/dev/null) && jq -e 'type == "object"' >/dev/null 2>&1 <<<"$listener" || listener=null
  fi

  # Before anything is sent to the app, so that its pages are as it starts with. Only on the port Trimates gave it.
  if [[ $ready == true && $(recipe '.hold // 0') != 0 && $port == $(recipe .port) ]]; then phase hold stay_up; fi
  local sorting; sorting=$(recipe '.tries != null')
  if [[ $sorting == true && $ready == true && $port == $(recipe .port) && -s $TRIES/first.json ]]; then phase tries try_edits "$WORK/$(recipe '.appDir // .dir // ""')"; fi

  local probe_exit=null
  if [[ $ready == true && $sorting != true ]]; then
    # The only line the launcher passes on from this stage: the app answers, so Trimates can say it is probing.
    echo "guest: stage probe" >&2
    install -d -o "$PROBE_USER" -g "$PROBE_USER" -m 0700 "$PROBED"
    # The probe reads the copy and writes only its own folder. Its arguments
    # come from the recipe as a list, never through a shell.
    local args=() a
    while IFS= read -r a; do args+=("$a"); done < <(jq -r --arg dir "$dir" --arg url "$url" --arg out /srv/probe/report.json \
      '.probe[] | split("{dir}") | join($dir) | split("{url}") | join($url) | split("{out}") | join($out)' "$R")
    # The first is a script inside the inspector's folder, and nothing outside it.
    [[ ${#args[@]} -gt 0 && ${args[0]} != /* && ${args[0]} != *..* ]] || { echo "guest: the probe must start with a script in the inspector's folder" >&2; exit 2; }
    # Trimates' control, as the probe's user: ordinary requests to the routes a fix may touch, before the
    # probe sends anything, so a limiter the probe trips does not answer them.
    local control_mode; control_mode=$(recipe '.control.mode // ""')
    # Before the usual comparison, whose requests may write.
    if carrying; then phase carry-new carry_new "$live"; fi
    if [[ -n $control_mode ]]; then
      local cfrom; cfrom=$(now_ms)
      as_probe 300 /opt/vmrun/control.mjs "$control_mode" "$live" /srv/probe/control.json || echo "guest: the control stopped" >&2
      jq -n --arg name control --argjson ms "$(( $(now_ms) - cfrom ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
    fi
    # What the running app was given, for the two steps that hold its database's address against it.
    if [[ -s $OUT/.env-used && $(recipe '.accounts != null or .count != null') == true ]]; then
      jq --slurpfile e "$OUT/.env-used" '.env = $e[0]' "$live" > "$live.own" && chown "$PROBE_USER" "$live.own" && chmod 0400 "$live.own"
    fi
    # Two people made in the copy, after the ordinary answers, which are compared from one VM to another, and before the
    # probe, which can use up what a limit on signing in allows.
    if [[ $(recipe '.accounts != null') == true && -s $live.own ]]; then
      local afrom; afrom=$(now_ms)
      as_probe 180 /opt/vmrun/accounts.mjs "$live.own" /srv/probe/accounts.json /srv/probe || echo "guest: the signing in stopped" >&2
      jq -n --arg name accounts --argjson ms "$(( $(now_ms) - afrom ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
      if [[ -s /srv/probe/accounts.json ]]; then hidden_json /srv/probe/accounts.json "$OUT/accounts.json"; fi
    fi
    # Only who made this copy knows that it is thrown away after, so Kerckhoffs is told by a word that root alone can
    # have left. Without it the probe asks from the app's own machine alone.
    local word="" was=""
    local -a late=()
    if [[ ${args[0]} == bin/kerckhoffs.js && " ${args[*]} " == *" --live "* ]]; then
      word=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
      install -d -o root -g "$PROBE_USER" -m 2750 /run/trimates
      (umask 027 && printf '%s' "$word" > /run/trimates/copy) && chown "root:$PROBE_USER" /run/trimates/copy && chmod 0440 /run/trimates/copy
      # The same call, for the writes that come last: its own report, and less time.
      for a in "${args[@]}"; do
        [[ $a != /srv/probe/report.json ]] || a=/srv/probe/last.json
        [[ $was != --time ]] || a=270
        late+=("$a"); was=$a
      done
      late+=(--in-copy "$word" --unfollowed-writes only)
      args+=(--in-copy "$word" --unfollowed-writes leave)
    fi
    local from; from=$(now_ms)
    probe_exit=0
    runuser -u "$PROBE_USER" -- timeout --kill-after=10 600 env -i HOME=/srv/probe PATH=/usr/local/bin:/usr/bin:/bin "$HEAP" /usr/local/bin/node /opt/vmrun/tool/"${args[@]}" >&2 || probe_exit=$?
    jq -n --arg name probe --argjson ms "$(( $(now_ms) - from ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
    if [[ -s /srv/probe/report.json ]]; then hidden_json /srv/probe/report.json "$OUT/probe.json"; fi
    # The pages the probe's findings name, which only its report can say, are plain GETs: read after it.
    if [[ $control_mode == baseline && -s /srv/probe/control.json ]]; then
      as_probe 300 /opt/vmrun/control.mjs more "$live" /srv/probe/report.json /srv/probe/control.json || echo "guest: the control's second pass stopped" >&2
    fi
    # Two sizes for the report, before a change that compresses and after it.
    if [[ $(recipe '.control.sizes == true') == true && -s /srv/probe/control.json ]]; then
      as_probe 90 /opt/vmrun/control.mjs sizes "$live" /srv/probe/control.json || echo "guest: the weighing of the page's files stopped" >&2
    fi
    if [[ -s /srv/probe/control.json ]]; then cp /srv/probe/control.json "$OUT/control.json"; carried_said; fi
    # After all that judges the running app, since it fills the tables. The project's own checks run on them filled, as
    # they do in every VM of a run that counts.
    if [[ $(recipe '.count != null') == true && -s $live.own ]]; then
      echo "guest: stage count" >&2
      local nfrom; nfrom=$(now_ms)
      as_probe 580 /opt/vmrun/count.mjs "$live.own" /srv/probe/count.json /srv/probe/session.json /srv/probe/admin.json || echo "guest: the counting stopped" >&2
      jq -n --arg name count --argjson ms "$(( $(now_ms) - nfrom ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
      if [[ -s /srv/probe/count.json ]]; then hidden_json /srv/probe/count.json "$OUT/count.json"; fi
    fi
    rm -f "$live.own"
    # Nothing shows that a write to a route whose code is not followed keeps to a made-up id, and one that does not may
    # change any record. So these come when nothing else is left to ask, the count included, and only where there are any.
    if [[ -n $word && $(recipe '.plans == null') == true ]] && jq -e '[.kerckhoffs.live.probed[]? | select(.outcome == "skipped" and ((.reason // "") | contains("so a write to it is asked last, after everything else")))] | length > 0' "$OUT/probe.json" >/dev/null 2>&1; then
      local lfrom; lfrom=$(now_ms)
      runuser -u "$PROBE_USER" -- timeout --kill-after=10 300 env -i HOME=/srv/probe PATH=/usr/local/bin:/usr/bin:/bin "$HEAP" /usr/local/bin/node /opt/vmrun/tool/"${late[@]}" >&2 || true
      jq -n --arg name last --argjson ms "$(( $(now_ms) - lfrom ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
      if [[ -s /srv/probe/last.json ]]; then hidden_json /srv/probe/last.json "$OUT/last.json"; fi
    fi
    # Last of all, since a claim may be that one request ends the app. As the probe's user, who may read the copy and
    # write only its own folder. What the app was given says how a seed's account signs in, and whether it runs as in
    # production.
    if [[ $(recipe '.plans != null') == true && -s $OUT/.env-used ]]; then
      local pfrom; pfrom=$(now_ms)
      jq --slurpfile e "$OUT/.env-used" '.env = $e[0]' "$live" > "$live.own" && chown "$PROBE_USER" "$live.own" && chmod 0400 "$live.own"
      # For claims about how the app starts, and that one request ends it: root's own, which the plans' program can only point at a part of a plan, in a
      # folder the app's user cannot open. Its output goes nowhere, or the pipe this stage writes to would stay open.
      local again=""
      if jq -e '[.plans.plans[].parts[]? | select(.kind == "starts" or .kind == "again" or .kind == "breaks")] | length > 0' "$R" >/dev/null; then
        install -d -o root -g "$PROBE_USER" -m 2750 /run/trimates
        /usr/local/bin/node /opt/vmrun/restart.mjs "$live" "$OUT/.env-used" /run/trimates/again </dev/null >/dev/null 2>&1 &
        again=$!
        for _ in $(seq 50); do [[ ! -S /run/trimates/again ]] || break; sleep 0.1; done
      fi
      as_probe 540 /opt/vmrun/plan.mjs "$live.own" /srv/probe/plans.json || echo "guest: the trying of claims stopped" >&2
      if [[ -n $again ]]; then kill "$again" 2>/dev/null || true; wait "$again" 2>/dev/null || true; fi
      rm -f "$live.own"
      jq -n --arg name plans --argjson ms "$(( $(now_ms) - pfrom ))" '{ name: $name, ms: $ms }' >> "$OUT/.phases"
      if [[ -s /srv/probe/plans.json ]]; then hidden_json /srv/probe/plans.json "$OUT/plans.json"; fi
    fi
  fi
  # The end of what the app printed, only when the run says a model will read it for the next recipe, and hidden in
  # as every report is.
  if [[ $ready != true && $(recipe '.log == true') == true ]]; then journalctl -u trimates-app --no-pager -n 300 -o cat 2>/dev/null | tail -c 65536 | hidden_lines | tail -c 32768 | iconv -c -f utf-8 -t utf-8 > "$OUT/.applog" || : > "$OUT/.applog"; else : > "$OUT/.applog"; fi
  systemctl stop trimates-app 2>/dev/null || true
  # They judge a fix, and an app that did not start is given none.
  if [[ $ready == true && $(recipe '(.checks // []) | length') -gt 0 ]]; then phase checks project_checks; fi
  [[ -s $OUT/probe.json ]] || echo 'null' > "$OUT/probe.json"
  [[ -s $OUT/control.json ]] || echo 'null' > "$OUT/control.json"
  [[ -s $OUT/addresses.json ]] || echo 'null' > "$OUT/addresses.json"
  [[ -s $OUT/count.json ]] || echo 'null' > "$OUT/count.json"
  [[ -s $OUT/accounts.json ]] || echo 'null' > "$OUT/accounts.json"
  [[ -s $OUT/plans.json ]] || echo 'null' > "$OUT/plans.json"
  [[ -s $OUT/last.json ]] || echo 'null' > "$OUT/last.json"

  jq -n \
    --slurpfile recipe "$R" --slurpfile start "$OUT/.start" --slurpfile phases <(jq -s '.' "$OUT/.phases") --slurpfile canary "$OUT/.canary" \
    --slurpfile checks <(if [[ -f $OUT/.checks ]]; then jq -s '.' "$OUT/.checks"; else echo null; fi) \
    --rawfile envRemoved "$OUT/.env-removed" --rawfile appLog "$OUT/.applog" --argjson ready "$ready" --argjson probeExit "$probe_exit" --argjson listener "$listener" \
    --slurpfile tries <(if [[ -s $OUT/.tries ]]; then cat "$OUT/.tries"; else echo null; fi) \
    --argjson fonts "$([[ -e $OUT/.fonts ]] && echo true || echo null)" --arg arch "$(uname -m)" --arg kernel "$(uname -r)" --arg node "$(node --version)" '
    { format: "trimates-vmrun/1",
      sha: $recipe[0].sha,
      vm: { arch: $arch, kernel: $kernel },
      tools: { node: $node },
      envFilesRemoved: ($envRemoved | split("\n") | map(select(length > 0))),
      wall: $canary[0],
      phases: $phases[0],
      appStarted: $ready,
      start: ($start[0] | { url, port, status, path, attempts, added, needs, alone } | with_entries(select(.value != null))),
      listener: $listener,
      fontsAnswered: $fonts,
      appLog: (if $appLog == "" then null else $appLog end),
      checks: $checks[0],
      tries: $tries[0],
      probeExit: $probeExit }' > "$OUT/run.json"
  hidden_json "$OUT/egress.json" "$OUT/egress.json"
  rm -f "$OUT"/.phases "$OUT"/.canary "$OUT"/.env-removed "$OUT"/.start "$OUT"/.checks "$OUT"/.applog "$OUT"/.env-used "$OUT"/.fonts "$OUT"/.not-carried "$OUT"/.start-old "$OUT"/.tries
  chmod -R a+rX "$OUT"
}

# Until the launcher says the Mac has read the app's pages, or the time the recipe gives for it is over.
stay_up() {
  echo "guest: stage up" >&2
  local until=$(( SECONDS + $(recipe .hold) ))
  while [[ ! -e /opt/vmrun/done ]] && (( SECONDS < until )); do sleep 1; done
}

as_probe() { runuser -u "$PROBE_USER" -- timeout --kill-after=10 "$1" env -i HOME=/srv/probe PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node "${@:2}" >&2; }

# With nothing, or old and where to leave what it set up, or new and where that was left.
start_app() {
  TRIMATES_UNMADE=$([[ -e $OUT/.unmade ]] && echo 1) /usr/local/bin/node /opt/vmrun/start.mjs "$R" "$OUT/.start" "$SECRETS" "$@" || true
  jq -e 'type == "object"' "$OUT/.start" >/dev/null 2>&1 || echo '{"ready":false,"needs":["Trimates could not tell whether the app started"]}' > "$OUT/.start"
}

# What the old code, or its build, left where any program of the app's user finds it: as that user, so a link leads
# nowhere it could not write, and none is followed. ctime, since that user can set a file's other times.
carry_clean() {
  local p; local -a at=()
  for p in "${TEMPS[@]}"; do
    [[ ! -L $p ]] || { not_carried left; continue; }
    [[ ! -d $p ]] || at+=("$p")
  done
  (( ${#at[@]} )) || return 0
  as_app find "${at[@]}" -xdev -mindepth 1 -user "$APP_USER" -cnewer "$KEPT/began" ! -type d -delete 2>/dev/null || true
  as_app find "${at[@]}" -xdev -mindepth 1 -depth -user "$APP_USER" -type d -empty -cnewer "$KEPT/began" -delete 2>/dev/null || true
  [[ -z $(find "${at[@]}" -xdev -mindepth 1 -user "$APP_USER" -cnewer "$KEPT/began" ! -type d -print -quit) ]] || not_carried left
}

carry_old() {
  (( $(since_boot) < 720 )) || { not_carried time; return 0; }
  carry_in old new
  as_carry list "$WORK" > "$KEPT/started.json" || not_carried failed
  carry which "$KEPT" "$WORK" > "$KEPT/which" || true
  [[ $(cat "$KEPT/which") == old ]] || not_carried not-its-code
  # Even with nothing to show any more: its tree and the database go on together.
  : > "$KEPT/ran"
  start_app old "$PAIR/state.json"
  mv "$OUT/.start" "$OUT/.start-old"
  if jq -e '.ready == true and (.url | test("^http://(127[.]0[.]0[.]1|\\[::1\\]):[0-9]+$"))' "$OUT/.start-old" >/dev/null 2>&1; then
    if carrying; then
      install -d -o "$PROBE_USER" -g "$PROBE_USER" -m 0700 "$PROBED"
      jq --slurpfile s "$OUT/.start-old" '.carry.routes as $r | . + { url: $s[0].url, port: $s[0].port } | .control = { mode: "baseline", salt: .control.salt, requests: [.control.requests[] | select("\(.method) \(.path)" as $k | $r | index($k))] }' "$R" > "$KEPT/live.json"
      chmod 0644 "$KEPT/live.json"
      as_probe 120 /opt/vmrun/control.mjs baseline "$KEPT/live.json" "$PROBED/old.json" || not_carried asked
      cp "$PROBED/old.json" "$KEPT/old.json" || not_carried asked
      # What is written once the answer is out counts too, and what is written as it stops.
      sleep 2
    fi
  else not_carried start; fi
  systemctl stop trimates-app 2>/dev/null || true
  pkill -KILL -u "$APP_USER" || true
  for _ in 1 2 3 4 5; do pgrep -u "$APP_USER" >/dev/null || break; sleep 1; done
  if pgrep -u "$APP_USER" >/dev/null; then not_carried still-running; fi
  local why=""
  # An answer kept in the database would be given by the new code too, and so would be called the same.
  if carrying; then
    carry read "$R" "$WORK" "$PAIR/after.json" || true
    why=$(carry wrote "$PAIR/state.json.before" "$PAIR/after.json" "$WORK" "$KEPT/unbuilt.json" "$KEPT/started.json") || why=unread
    if [[ -n $why ]]; then not_carried "$why"; fi
  fi
  carry_clean
  why=$(as_carry over "$WORK" "$PAIR/new" "$KEPT/unbuilt.json" "$KEPT/started.json" "$KEPT") || why=not-carried-over
  if [[ -n $why ]]; then not_carried "$why"; fi
  # Its setup is not repeated for the new code, so what it kept in files and did not reach the new tree is a lack.
  if [[ $why == not-carried-over && -s $PAIR/state.json ]]; then
    jq '.needs += ["what its setup wrote could not be put beside the changed code"]' "$PAIR/state.json" > "$PAIR/state.x" && mv "$PAIR/state.x" "$PAIR/state.json"
  fi
  carry_in new old
  chmod 0700 "$PAIR"
  carry which "$KEPT" "$WORK" >> "$KEPT/which" || true
  [[ $(tail -n 1 "$KEPT/which") == new ]] || not_carried not-its-code
}

carry_new() {
  jq -e -n --slurpfile a "$OUT/.start-old" --slurpfile b "$OUT/.start" '$a[0].url == $b[0].url' >/dev/null || { not_carried port; return 0; }
  jq -e -n --slurpfile a "$OUT/.start-old" --slurpfile b "$OUT/.start" '$b[0].attempts == 1 and $a[0].added == $b[0].added' >/dev/null || { not_carried other-settings; return 0; }
  jq --slurpfile was "$KEPT/old.json" '.control = { mode: "compare", salt: .control.salt, requests: [.control.requests[] | select($was[0].answers["\(.method) \(.path)"])], baseline: $was[0].answers }' "$1" > "$KEPT/live.json"
  { as_probe 120 /opt/vmrun/control.mjs compare "$KEPT/live.json" "$PROBED/new.json" && cp "$PROBED/new.json" "$KEPT/new.json"; } || not_carried asked
}

carried_said() {
  [[ $(recipe '.carry != null') == true ]] || return 0
  if ! carrying || ! carry say "$KEPT/old.json" "$KEPT/new.json" "$KEPT/which" > "$OUT/.carried"; then
    not_carried failed 2>/dev/null
    jq -R --argjson ran "$([[ -e $KEPT/ran ]] && echo true || echo false)" '{ ready: false, needs: ., ran: $ran }' "$OUT/.not-carried" > "$OUT/.carried"
  fi
  jq --slurpfile c "$OUT/.carried" '. + { carried: $c[0] }' "$OUT/control.json" > "$OUT/.with" && mv "$OUT/.with" "$OUT/control.json"
  rm -f "$OUT/.carried" "$OUT/.with"
}

# The project's own checks, its test script and the steps its CI runs, against this checkout and its build: each
# in its folder as the app's user, with the app's env, behind the wall, as GitHub runs a step. Steps share what
# they leave running, as in a job, and all of it is stopped after. Only whether each ran and passed goes back:
# what it prints stays here, since it can hold the app's secrets. Those the time did not reach are said.
project_checks() {
  echo "guest: stage checks" >&2
  local n budget until i left code started file
  n=$(recipe '.checks | length')
  budget=$(recipe '.checksBudget // 600')
  until=$(( $(date +%s) + budget ))
  local -a envs=()
  while IFS= read -r -d '' e; do envs+=("$e"); done < <(app_env)
  : > "$OUT/.checks"
  install -d -m 0755 /opt/vmrun/checks
  for (( i = 0; i < n; i++ )); do
    left=$(( until - $(date +%s) ))
    if (( left < 15 )); then
      jq -n -c --argjson i "$i" '{ index: $i, ran: false }' >> "$OUT/.checks"
      continue
    fi
    file=/opt/vmrun/checks/$i.sh
    recipe ".checks[$i].run" > "$file"
    chmod 0644 "$file"
    code=0
    started=$(date +%s)
    as_app timeout --kill-after=10 "$left" env "${envs[@]}" bash -c 'cd -- "$1" && exec bash --noprofile --norc -eo pipefail "$2"' _ "$WORK/$(recipe ".checks[$i].dir")" "$file" >/dev/null 2>&1 </dev/null || code=$?
    jq -n -c --argjson i "$i" --argjson code "$code" --argjson s "$(( $(date +%s) - started ))" \
      '{ index: $i, ran: true, passed: ($code == 0), timedOut: ($code == 124 or $code == 137), s: $s }' >> "$OUT/.checks"
  done
  pkill -KILL -u "$APP_USER" 2>/dev/null || true
}

valid_recipe
case $stage in
  provision) mkdir -p "$OUT"; : > "$OUT/.phases"; phase swap add_swap; phase provision provision ;;
  seal) seal ;;
  tool) tool ;;
  # What the project's own programs print goes to the launcher's log on the Mac.
  install) install_stage 2>&1 | hidden_lines ;;
  run) run_stage 2>&1 | hidden_lines ;;
  *) echo "guest: unknown stage $stage" >&2; exit 2 ;;
esac
