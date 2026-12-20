#!/usr/bin/env bash
# Starts Firebase's Firestore, Realtime Database and Storage emulators on the
# loopback interface and runs scripts/emulator-check.js against them: every
# k04 planted row and decoy, checked by Firebase's own rules engines.
# Development and CI only (.github/workflows/kerckhoffs-emulator.yml); not part of
# npm test, since it needs Java and the Firebase CLI.
#
# Needs Java 21 or later. Uses the firebase command when it is installed,
# otherwise fetches firebase-tools with npx at the version pinned below.
# The project ID is a demo- one, which the CLI keeps offline. Work files go
# to dist/emulator/.
#
# Usage: bash scripts/emulator-check.sh

set -euo pipefail

FIREBASE_TOOLS_VERSION="15.36.0"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/dist/emulator"

if ! command -v java >/dev/null 2>&1; then
  echo "emulator-check: Java is not installed; the emulators need Java 21 or later" >&2
  exit 1
fi
JAVA_MAJOR="$(java -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -n 1)"
if [ -z "$JAVA_MAJOR" ] || [ "$JAVA_MAJOR" -lt 21 ]; then
  echo "emulator-check: Java ${JAVA_MAJOR:-?} found; the emulators need Java 21 or later" >&2
  exit 1
fi

if command -v firebase >/dev/null 2>&1; then
  FIREBASE=(firebase)
else
  FIREBASE=(npx -y "firebase-tools@${FIREBASE_TOOLS_VERSION}")
fi

# A project directory for the emulators: loopback ports, no UI, and rules
# that deny everything until the check loads each twin's own.
mkdir -p "$OUT"
cat > "$OUT/firebase.json" <<'JSON'
{
  "firestore": { "rules": "firestore.rules" },
  "database": { "rules": "database.rules.json" },
  "storage": { "rules": "storage.rules" },
  "emulators": {
    "firestore": { "host": "127.0.0.1", "port": 8080 },
    "database": { "host": "127.0.0.1", "port": 9000 },
    "storage": { "host": "127.0.0.1", "port": 9199 },
    "ui": { "enabled": false },
    "singleProjectMode": true
  }
}
JSON
printf "rules_version = '2';\nservice cloud.firestore { match /databases/{database}/documents { match /{document=**} { allow read, write: if false; } } }\n" > "$OUT/firestore.rules"
printf "rules_version = '2';\nservice firebase.storage { match /b/{bucket}/o { match /{allPaths=**} { allow read, write: if false; } } }\n" > "$OUT/storage.rules"
printf '{ "rules": { ".read": false, ".write": false } }\n' > "$OUT/database.rules.json"

cd "$OUT"
"${FIREBASE[@]}" emulators:exec --project demo-kerckhoffs --only firestore,database,storage \
  "node \"$ROOT/scripts/emulator-check.js\""
