#!/usr/bin/env bash
# Builds the signed release APK and publishes it for in-app updates (backend/app-releases).
# Usage: [NOTES_VI="Ghi chú tiếng Việt"] scripts/publish-release.sh [--bump] "Release notes shown in the app"
# Needs android/keystore.properties (untracked) pointing at the release keystore.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f keystore.properties ] || { echo "keystore.properties missing: release signing key not configured" >&2; exit 1; }
if [ "${1:-}" = "--bump" ]; then
  shift
  code=$(grep '^versionCode=' version.properties | cut -d= -f2)
  name=$(grep '^versionName=' version.properties | cut -d= -f2)
  code=$((code + 1)); IFS=. read -r a b c <<<"$name"; name="$a.$b.$((c + 1))"
  sed -i "s/^versionCode=.*/versionCode=$code/; s/^versionName=.*/versionName=$name/" version.properties
fi
notes="${1:-}"
code=$(grep '^versionCode=' version.properties | cut -d= -f2)
name=$(grep '^versionName=' version.properties | cut -d= -f2)
./gradlew :app:assembleRelease --no-daemon -q --max-workers=1
apk=app/build/outputs/apk/release/app-release.apk
out=../backend/app-releases
rm -f "$out"/*.apk
file="omybuds-manager-$code.apk"
cp "$apk" "$out/$file"
sha=$(sha256sum "$out/$file" | cut -d' ' -f1)
size=$(stat -c %s "$out/$file")
NOTES="$notes" NOTES_VI="${NOTES_VI:-}" CODE="$code" NAME="$name" FILE="$file" SHA="$sha" SIZE="$size" python3 - > "$out/latest.json" <<'PY'
import json, os, datetime
print(json.dumps({"versionCode": int(os.environ["CODE"]), "versionName": os.environ["NAME"], "file": os.environ["FILE"], "sha256": os.environ["SHA"], "size": int(os.environ["SIZE"]), "notes": os.environ["NOTES"], "notesVi": os.environ.get("NOTES_VI", ""), "publishedAt": datetime.datetime.now(datetime.timezone.utc).isoformat()}, indent=2))
PY
echo "Published $name ($code) $size bytes -> $out/$file"
