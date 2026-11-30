#!/usr/bin/env python3
"""Install the issued APK on a fresh offline AVD and record its two customer journeys."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET

PACKAGE = "de.knaba.mobile.showcase17"
ACTIVITY = PACKAGE + "/de.knaba.mobile.ErpConsoleActivity"
IMAGE = "system-images;android-36;google_apis;x86_64"
SDK = Path(os.environ["ANDROID_HOME"])
RUNNER = Path(os.environ["RUNNER_TEMP"])
SHA = os.environ["SOURCE_SHA"]
APK = RUNNER / "showcase-apk/KNABA-Demo-17.apk"
EVIDENCE = RUNNER / "showcase-evidence"
ADB = [str(SDK / "platform-tools/adb"), "-s", "emulator-5562"]


def run(*cmd, timeout=40, **options):
    return subprocess.run(cmd, timeout=timeout, check=True, **options)


def device(*args, timeout=40):
    return run(*ADB, *args, timeout=timeout, capture_output=True, text=True).stdout.strip()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def visible_nodes():
    xml_path = "/sdcard/knaba-showcase-ui.xml"
    device("shell", "uiautomator", "dump", xml_path)
    root = ET.fromstring(device("exec-out", "cat", xml_path))
    return [n for n in root.iter("node") if n.get("package") == PACKAGE and n.get("text")]


def seek(label, *, tap=False, scroll=False, prefix=False):
    end = time.monotonic() + 24
    while time.monotonic() < end:
        nodes = visible_nodes()
        for node in nodes:
            value = node.get("text").casefold()
            matches = value.startswith(label.casefold()) if prefix else value == label.casefold()
            if matches and (not tap or node.get("clickable") == "true"):
                if tap:
                    bounds = list(map(int, re.findall(r'\d+', node.get("bounds"))))
                    x1, y1, x2, y2 = bounds
                    device("shell", "input", "tap", str((x1+x2)//2), str((y1+y2)//2))
                return
        if scroll:
            device("shell", "input", "swipe", "530", "1830", "530", "680", "400")
        time.sleep(0.3)
    raise RuntimeError(f"Missing {label!r}. Visible texts: {[n.get('text') for n in nodes]}")


def capture(name):
    time.sleep(0.5)
    pixels = run(*ADB, "exec-out", "screencap", "-p", capture_output=True).stdout
    assert pixels[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>II', pixels[16:24]) == (1080, 2340)
    (EVIDENCE / (name + ".png")).write_bytes(pixels)


def journeys():
    seek("Partner-Demo")
    seek("Mitarbeiter-Demo")
    capture("home")
    seek("Partner-Demo", tap=True)
    order = "Auftrag DEMO-ATRIUM-017"
    seek(order, scroll=True)
    capture("orders")
    seek(order, tap=True)
    seek("Aktualisiert am ", prefix=True, scroll=True)
    seek("Eingeplant")
    capture("detail")
    device("shell", "input", "keyevent", "KEYCODE_BACK")
    seek(order, scroll=True)
    seek("Demo beenden", tap=True)
    seek("Mitarbeiter-Demo", tap=True)
    seek("Mein Arbeitsbereich")
    seek("Aktive Objekte")
    capture("dashboard")
    seek("Aufgaben", tap=True, prefix=True, scroll=True)
    seek("Details öffnen", scroll=True)
    capture("tasks")
    device("shell", "input", "keyevent", "KEYCODE_BACK")
    seek("Mein Arbeitsbereich")


def finish_video(recorder, folder):
    # The screen captures and the UI assertions are authoritative on hosts without a video codec.
    if recorder is None:
        return
    try:
        if recorder.poll() is None:
            subprocess.run([*ADB, "shell", "pkill", "-INT", "-x", "screenrecord"], timeout=8)
        recorder.wait(timeout=10)
        local = folder / "walkthrough.mp4"
        device("pull", "/sdcard/knaba-showcase.mp4", str(local))
        if not shutil.which("ffprobe"):
            return
        output = run("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                     "stream=codec_name:format=duration", "-of", "json", str(local), capture_output=True, text=True)
        info = json.loads(output.stdout)
        if info["streams"][0]["codec_name"] == "h264" and float(info["format"]["duration"]) >= 8:
            shutil.copyfile(local, EVIDENCE / "walkthrough.mp4")
    except (OSError, subprocess.SubprocessError, ValueError, IndexError, KeyError) as error:
        print("Optional video unavailable:", type(error).__name__)
    finally:
        if recorder.poll() is None:
            recorder.kill()
            recorder.wait(timeout=5)


def verify_on_device(folder):
    assert device("shell", "getprop", "ro.build.version.sdk") == "36"
    device("shell", "svc", "wifi", "disable")
    device("shell", "svc", "data", "disable")
    device("shell", "wm", "size", "1080x2340")
    device("shell", "wm", "density", "360")
    device("shell", "input", "keyevent", "82")
    assert f"package:{PACKAGE}" not in device("shell", "pm", "list", "packages").splitlines()
    assert "Success" in device("install", "--no-streaming", str(APK)).splitlines()
    installed_path = device("shell", "pm", "path", PACKAGE)
    assert re.fullmatch(r'package:/data/app/[^\s]+/base\.apk', installed_path), installed_path
    installed = folder / "installed.apk"
    device("pull", installed_path.removeprefix("package:"), str(installed))
    file_hash = digest(APK)
    assert digest(installed) == file_hash
    launch = device("shell", "am", "start", "-W", "-a", "android.intent.action.MAIN", "-c",
                    "android.intent.category.LAUNCHER", "-n", ACTIVITY)
    assert re.search(r'^Status:\s*ok\s*$', launch, re.M), launch
    (EVIDENCE / "launch.txt").write_text(launch + "\n")
    seek("Partner-Demo")
    recorder = None
    try:
        recorder = subprocess.Popen([*ADB, "shell", "screenrecord", "--size", "720x1560", "--bit-rate",
                                     "4000000", "--time-limit", "120", "/sdcard/knaba-showcase.mp4"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        pass
    try:
        journeys()
    finally:
        finish_video(recorder, folder)
    assert any("ResumedActivity" in line and ACTIVITY in line
               for line in device("shell", "dumpsys", "activity", "activities").splitlines())
    screenshots = {p.name: digest(p) for p in sorted(EVIDENCE.glob("*.png"))}
    assert len(set(screenshots.values())) == 5
    receipt = dict(sourceGitSha=SHA, apkSha256=file_hash, installedApkSha256=digest(installed), package=PACKAGE,
                   api=36, abi=device("shell", "getprop", "ro.product.cpu.abi"), language="de",
                   partnerOrder="DEMO-ATRIUM-017", partnerDetailAndBack=True, employeeTaskList=True,
                   screenshots=screenshots, physicalDeviceInstall="NOT_RUN", liveCompanyData="NONE")
    (EVIDENCE / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")


def main():
    assert run("git", "rev-parse", "HEAD", capture_output=True, text=True).stdout.strip() == SHA
    assert (APK.parent / "source.txt").read_text().strip() == SHA
    run("sha256sum", "--check", "SHA256SUMS", cwd=APK.parent)
    EVIDENCE.mkdir()
    with tempfile.TemporaryDirectory(dir=RUNNER, prefix="knaba-showcase-") as work:
        folder = Path(work)
        user = folder / "android"
        avd_dir = user / "avd"
        avd_dir.mkdir(parents=True)
        os.environ.update(ANDROID_USER_HOME=str(user), ANDROID_EMULATOR_HOME=str(user), ANDROID_AVD_HOME=str(avd_dir))
        devices = run(str(SDK / "platform-tools/adb"), "devices", capture_output=True, text=True).stdout
        assert not re.search(r'^emulator-5562\s', devices, re.M)
        name = "knaba-showcase-" + str(os.getpid())
        run(str(SDK / "cmdline-tools/latest/bin/avdmanager"), "create", "avd", "--name", name,
            "--device", "pixel_6", "--path", str(avd_dir / (name + ".avd")), "--package", IMAGE,
            input="no\n", text=True, timeout=60)
        with (folder / "emulator.log").open("w+") as log:
            emulator = subprocess.Popen([str(SDK / "emulator/emulator"), "-avd", name, "-port", "5562",
                                         "-no-window", "-no-audio", "-no-boot-anim", "-no-snapshot", "-no-metrics",
                                         "-gpu", "software", "-accel", "on", "-memory", "2048", "-cores", "2"],
                                        stdout=log, stderr=subprocess.STDOUT)
            try:
                deadline = time.monotonic() + 260
                while time.monotonic() < deadline:
                    if emulator.poll() is not None:
                        log.seek(0)
                        raise RuntimeError(log.read()[-2500:])
                    system = subprocess.run([*ADB, "shell", "getprop", "sys.boot_completed"],
                                            capture_output=True, text=True, timeout=15)
                    if system.stdout.strip() == "1":
                        break
                    time.sleep(2)
                else:
                    raise RuntimeError("Android 16 emulator boot timed out")
                assert name in device("emu", "avd", "name").splitlines()
                verify_on_device(folder)
            finally:
                emulator.terminate()
                try:
                    emulator.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    emulator.kill()
                    emulator.wait(timeout=5)


if __name__ == "__main__":
    main()
