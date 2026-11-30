#!/usr/bin/env bash
# Run only on an isolated CI emulator. The QA identity and signed APK stay temporary.
set -euo pipefail
umask 077
unsigned_dir="${RUNNER_TEMP:?}/unsigned-release"
evidence="$RUNNER_TEMP/release-smoke-evidence"
qa=$(mktemp -d "$RUNNER_TEMP/knaba-qa.XXXXXXXX")
emulator_pid=
cleanup() {
  if [[ -n "$emulator_pid" ]]; then kill "$emulator_pid" 2>/dev/null || true; fi
  rm -rf -- "$qa"
}
trap cleanup EXIT
mkdir "$evidence"
test "$(cat "$unsigned_dir/source-sha.txt")" = "${SOURCE_SHA:?}"
test "$(git rev-parse HEAD)" = "$SOURCE_SHA"
(cd "$unsigned_dir" && sha256sum --check SHA256SUMS)
unsigned="$unsigned_dir/knaba-release-unsigned.apk"
signed="$qa/qa-only.apk"
sdk="${ANDROID_HOME:?}/build-tools/35.0.0"
export KNABA_QA_PASSWORD
KNABA_QA_PASSWORD=$(openssl rand -hex 24)
keytool -genkeypair -storetype PKCS12 -keystore "$qa/temporary.p12" -storepass:env KNABA_QA_PASSWORD \
  -keypass:env KNABA_QA_PASSWORD -alias emulator -keyalg RSA -keysize 2048 -validity 2 -dname 'CN=KNABA CI temporary emulator QA'
"$sdk/apksigner" sign --ks "$qa/temporary.p12" --ks-key-alias emulator --ks-pass env:KNABA_QA_PASSWORD \
  --v1-signing-enabled false --v2-signing-enabled true --v4-signing-enabled false --out "$signed" "$unsigned"
unset KNABA_QA_PASSWORD
"$sdk/apksigner" verify --verbose --print-certs "$signed" > "$evidence/temporary-signer.txt"
# APK v2+ adds its signature outside ZIP entries. Prove all payload bytes still match.
python3 - "$unsigned" "$signed" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as original, zipfile.ZipFile(sys.argv[2]) as signed:
    names = original.namelist()
    assert len(names) == len(set(names)) and names == signed.namelist(), 'Release entries differ'
    assert all(original.read(name) == signed.read(name) for name in names), 'Release payload differs'
PY
export ANDROID_USER_HOME="$qa/user" ANDROID_EMULATOR_HOME="$qa/user" ANDROID_AVD_HOME="$qa/user/avd"
mkdir -p "$ANDROID_AVD_HOME"
"$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager" create avd --name knaba-release --device pixel_6 \
  --path "$ANDROID_AVD_HOME/knaba-release.avd" --package 'system-images;android-35;google_apis;x86_64' <<< no
"$ANDROID_HOME/emulator/emulator" -avd knaba-release -port 5554 -no-window -no-audio -no-boot-anim \
  -no-snapshot -no-metrics -gpu software -accel on -memory 2048 -cores 2 > "$qa/emulator.log" 2>&1 &
emulator_pid=$!
device() { timeout 45 "$ANDROID_HOME/platform-tools/adb" -s emulator-5554 "$@"; }
for ((attempt=0; attempt<120; attempt++)); do
  if ! kill -0 "$emulator_pid" 2>/dev/null; then tail -50 "$qa/emulator.log" >&2; exit 1; fi
  if [[ "$(device shell getprop sys.boot_completed 2>/dev/null || true)" == 1 ]]; then break; fi
  sleep 2
done
test "$(device shell getprop sys.boot_completed)" = 1
test "$(device shell getprop ro.build.version.sdk)" = 35
device shell svc wifi disable
device shell svc data disable
device shell wm size 1080x3200
device shell wm density 320
device shell input keyevent 82
package=de.knaba.mobile
device shell pm list packages "$package" > "$qa/before.txt"
if grep -Fxq "package:$package" "$qa/before.txt"; then echo 'Expected a clean install' >&2; exit 1; fi
device install --no-streaming "$signed" | tee "$evidence/install.txt"
grep -Fxq 'Success' "$evidence/install.txt"
installed=$(device shell pm path "$package")
[[ "$installed" =~ ^package:/data/app/[^[:space:]]+/base\.apk$ ]]
device pull "${installed#package:}" "$qa/installed.apk"
cmp "$signed" "$qa/installed.apk"
device shell am start -W -S -a android.intent.action.MAIN -c android.intent.category.LAUNCHER \
  -n "$package/.ErpConsoleActivity" > "$evidence/launch.txt"
grep -Eq '^Status:[[:space:]]*ok[[:space:]]*$' "$evidence/launch.txt"
# A tall viewport and scrolling reach both the sign-in button and the privacy footer.
device shell input swipe 540 2850 540 350 400
device shell uiautomator dump /sdcard/knaba-login.xml
device pull /sdcard/knaba-login.xml "$qa/login.xml"
python3 - "$qa/login.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1])
texts = {node.get('text', '').casefold() for node in root.iter('node') if node.get('package') == 'de.knaba.mobile'}
labels = {node.get('name'): node.text.casefold() for node in ET.parse('erp/apps/mobile-android/app/src/main/res/values/strings.xml').iter('string') if node.text}
assert {labels['erp_privacy'], labels['erp_sign_in']} <= texts, 'Missing clean-install German login UI'
assert not {labels['erp_try_demo'], labels['erp_demo_intro']} & texts, 'Demo entry visible in release'
PY
device shell dumpsys activity activities | grep -E 'ResumedActivity.*de\.knaba\.mobile/(de\.knaba\.mobile)?\.ErpConsoleActivity' > "$evidence/foreground.txt"
(cd "$unsigned_dir" && sha256sum --check SHA256SUMS)
printf 'sourceGitSha=%s\nunsignedSha256=%s\ntemporarySignedSha256=%s\ninstalledSha256=%s\n' \
  "$SOURCE_SHA" "$(sha256sum "$unsigned" | cut -d' ' -f1)" "$(sha256sum "$signed" | cut -d' ' -f1)" \
  "$(sha256sum "$qa/installed.apk" | cut -d' ' -f1)" > "$evidence/emulator-receipt.txt"
