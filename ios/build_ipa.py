"""Build the bundled iOS workspace on macOS. No Apple account needed here."""
import hashlib
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
from zipfile import ZipFile

IOS = Path(__file__).resolve().parent
DEST = IOS.parent / "output" / "ios" / "unsigned"
APP = "NongPlanner.app"
WEB = ("index.html", "planner.js", "planner.css")


def check_info(info):
    if info.get("CFBundleSupportedPlatforms") != ["iPhoneOS"]:
        raise ValueError("Expected an iPhoneOS device build, not the simulator")
    if 2 not in info.get("UIDeviceFamily", []):
        raise ValueError("iPad missing from device families")
    version = info.get("CFBundleShortVersionString", "")
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,2}", version):
        raise ValueError("Missing or invalid marketing version")
    if info.get("CFBundleExecutable") != "NongPlanner":
        raise ValueError("Unexpected executable")
    return version


def verify(ipa):
    prefix = f"Payload/{APP}/"
    with ZipFile(ipa) as archive:
        if archive.testzip():
            raise ValueError("Corrupt IPA")
        info = plistlib.loads(archive.read(prefix + "Info.plist"))
        check_info(info)
        exe = archive.getinfo(prefix + info["CFBundleExecutable"])
        if not exe.file_size or not (exe.external_attr >> 16) & 0o111:
            raise ValueError("Missing or non-executable app binary")
        for filename in WEB:
            asset = archive.read(prefix + "Web/" + filename)
            if not asset or asset != (IOS / "NongPlanner.swiftpm" / "Web" / filename).read_bytes():
                raise ValueError("Incorrect offline asset: " + filename)
        if prefix + "embedded.mobileprovision" in archive.namelist():
            raise ValueError("Unexpected provisioning profile")


def run(*args):
    subprocess.run(args, cwd=IOS, check=True)


def main():
    if sys.platform != "darwin":
        raise SystemExit("Run on a GitHub Actions macOS runner or a Mac with Xcode.")
    run("xcodebuild", "-version")
    with tempfile.TemporaryDirectory(prefix="nong-ipa-") as temp:
        work = Path(temp)
        derived = work / "DerivedData"
        run("xcodebuild", "-project", "NongPlanner.xcodeproj", "-scheme", "NongPlanner",
            "-configuration", "Release", "-sdk", "iphoneos", "-destination", "generic/platform=iOS",
            "-derivedDataPath", str(derived), "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO",
            "CODE_SIGN_IDENTITY=", "ARCHS=arm64", "ONLY_ACTIVE_ARCH=NO", "build")
        app = derived / "Build" / "Products" / "Release-iphoneos" / APP
        version = check_info(plistlib.loads((app / "Info.plist").read_bytes()))
        run("xcrun", "lipo", str(app / "NongPlanner"), "-verify_arch", "arm64")
        payload = work / "Payload"
        payload.mkdir()
        run("ditto", str(app), str(payload / APP))
        ipa = work / f"Nong-Planner-{version}-unsigned.ipa"
        run("ditto", "-c", "-k", "--norsrc", "--keepParent", str(payload), str(ipa))
        verify(ipa)
        data = ipa.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        DEST.mkdir(parents=True, exist_ok=True)
        (DEST / ipa.name).write_bytes(data)
        (DEST / (ipa.name + ".sha256")).write_text(f"{digest}  {ipa.name}\n", encoding="ascii")
        print(f"Verified unsigned device package: {ipa.name} SHA256 {digest}")


if __name__ == "__main__":
    main()
