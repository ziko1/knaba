#!/usr/bin/env bash
# Exercise the two provided APKs only on the fresh AVD created by this run.
set -euo pipefail
umask 077
legacy=de.knaba.mobile.partner.test
candidate=${EXPECTED_CANDIDATE_PACKAGE:-de.knaba.mobile.partner.preview18}
[[ "$candidate" =~ ^de\.knaba\.mobile\.partner\.[a-z][a-z0-9_]*$ && "$candidate" != "$legacy" ]]
test "$(git rev-parse HEAD)" = "${SOURCE_SHA:?}"
test -s "${LEGACY_APK:?}"
test -s "${CANDIDATE_APK:?}"
sdk="${ANDROID_HOME:?}/build-tools/35.0.0"
evidence="${RUNNER_TEMP:?}/partner-coinstall-evidence"
qa=$(mktemp -d "$RUNNER_TEMP/knaba-coinstall.XXXXXXXX")
emulator_pid=
cleanup() {
  if [[ -n "$emulator_pid" ]]; then kill "$emulator_pid" 2>/dev/null || true; wait "$emulator_pid" || true; fi
  rm -rf -- "$qa"
}
trap cleanup EXIT
mkdir "$evidence"
inspect() {
  local input=$1 package=$2
  "$sdk/aapt" dump badging "$input" > "$qa/$package.manifest"
  grep -Fq "package: name='$package' " "$qa/$package.manifest"
  "$sdk/apksigner" verify --verbose --print-certs "$input" > "$qa/$package.signers"
  sed -nE 's/^Signer #[0-9]+ certificate SHA-256 digest: ([0-9a-fA-F]{64})$/\1/p' "$qa/$package.signers" > "$qa/$package.cert"
}
inspect "$LEGACY_APK" "$legacy"
inspect "$CANDIDATE_APK" "$candidate"
legacy_cert=$(cat "$qa/$legacy.cert")
candidate_cert=$(cat "$qa/$candidate.cert")
[[ "$legacy_cert" =~ ^[0-9a-fA-F]{64}$ && "$candidate_cert" =~ ^[0-9a-fA-F]{64}$ ]]
[[ "${legacy_cert,,}" != "${candidate_cert,,}" ]]

export ANDROID_USER_HOME="$qa/user" ANDROID_EMULATOR_HOME="$qa/user" ANDROID_AVD_HOME="$qa/user/avd"
mkdir -p "$ANDROID_AVD_HOME"
avd="knaba-partner-coinstall-$$"
port=5562
device() { timeout 50 "$ANDROID_HOME/platform-tools/adb" -s "emulator-$port" "$@"; }
"$ANDROID_HOME/platform-tools/adb" devices > "$qa/devices"
if grep -Eq "^emulator-$port[[:space:]]" "$qa/devices"; then echo 'Emulator port is in use' >&2; exit 1; fi
"$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager" create avd --name "$avd" --device pixel_6 \
  --path "$ANDROID_AVD_HOME/$avd.avd" --package 'system-images;android-36;google_apis;x86_64' <<< no
"$ANDROID_HOME/emulator/emulator" -avd "$avd" -port "$port" -no-window -no-audio -no-boot-anim \
  -no-snapshot -no-metrics -gpu software -accel on -memory 2048 -cores 2 > "$qa/emulator.log" 2>&1 &
emulator_pid=$!
deadline=$((SECONDS + 260))
while ((SECONDS < deadline)); do
  if ! kill -0 "$emulator_pid" 2>/dev/null; then tail -40 "$qa/emulator.log" >&2; exit 1; fi
  if [[ "$(device shell getprop sys.boot_completed 2>/dev/null || true)" == 1 ]]; then break; fi
  sleep 2
done
test "$(device shell getprop sys.boot_completed)" = 1
device emu avd name | tr -d '\r' | grep -Fx "$avd"
test "$(device shell getprop ro.build.version.sdk)" = 36
test "$(device shell getprop ro.product.cpu.abi)" = x86_64
device shell svc wifi disable
device shell svc data disable
device shell input keyevent 82
device shell pm list packages > "$qa/packages-before"
for package in "$legacy" "$candidate"; do
  if grep -Fxq "package:$package" "$qa/packages-before"; then echo "Expected clean AVD: $package" >&2; exit 1; fi
done
install_apk() {
  device install --no-streaming "$1" > "$qa/install.txt"
  cat "$qa/install.txt"
  grep -Fxq 'Success' "$qa/install.txt"
}
install_apk "$LEGACY_APK"
marker_result=NOT_CHECKED_NON_DEBUGGABLE
marker="knaba-coinstall-$SOURCE_SHA-$$"
if grep -Fxq application-debuggable "$qa/$legacy.manifest"; then
  device shell run-as "$legacy" mkdir -p files
  printf '%s\n' "$marker" | device shell -T run-as "$legacy" tee files/knaba-coinstall-marker > /dev/null
  test "$(device shell run-as "$legacy" cat files/knaba-coinstall-marker)" = "$marker"
  marker_result=PENDING
fi
install_apk "$CANDIDATE_APK"
activity="$candidate/de.knaba.mobile.ErpConsoleActivity"
device shell am start -W -S -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$activity" > "$evidence/launch.txt"
grep -Eq '^Status:[[:space:]]*ok[[:space:]]*$' "$evidence/launch.txt"
sleep 2
device shell pidof "$candidate"
device shell dumpsys activity activities | grep -F ResumedActivity | grep -F "$activity" > "$evidence/foreground.txt"
pull_installed() {
  local package=$1 input=$2 path
  path=$(device shell pm path "$package")
  [[ "$path" =~ ^package:/data/app/[^[:space:]]+/base\.apk$ ]]
  device pull "${path#package:}" "$qa/$package.apk"
  cmp "$input" "$qa/$package.apk"
}
pull_installed "$legacy" "$LEGACY_APK"
pull_installed "$candidate" "$CANDIDATE_APK"
if [[ "$marker_result" == PENDING ]]; then
  test "$(device shell run-as "$legacy" cat files/knaba-coinstall-marker)" = "$marker"
  marker_result=PASS
fi
sha() { sha256sum "$1" | cut -d' ' -f1; }
{
  printf 'sourceGitSha=%s\napi=36\nabi=x86_64\n' "$SOURCE_SHA"
  printf 'legacyPackage=%s\nlegacyManifestIdentity=%s\nlegacySignerSha256=%s\n' "$legacy" "$(sed -n '1p' "$qa/$legacy.manifest")" "$legacy_cert"
  printf 'legacyInputSha256=%s\nlegacyInstalledSha256=%s\nlegacyPrivateMarker=%s\n' "$(sha "$LEGACY_APK")" "$(sha "$qa/$legacy.apk")" "$marker_result"
  printf 'candidatePackage=%s\ncandidateManifestIdentity=%s\ncandidateSignerSha256=%s\n' "$candidate" "$(sed -n '1p' "$qa/$candidate.manifest")" "$candidate_cert"
  printf 'candidateInputSha256=%s\ncandidateInstalledSha256=%s\nforegroundActivity=%s\n' "$(sha "$CANDIDATE_APK")" "$(sha "$qa/$candidate.apk")" "$activity"
} > "$evidence/receipt.txt"
