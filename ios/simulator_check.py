"""Launch an isolated iPad simulator on a hosted macOS runner before building the device IPA."""
import json
import os
import plistlib
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

IOS = Path(__file__).resolve().parent
ART = IOS.parent / 'output' / 'ios' / 'simulator'


def sim(*args, timeout=90):
    return subprocess.check_output(['xcrun', 'simctl', *args], text=True, timeout=timeout).strip()


def available_devices(groups):
    choices = []
    for runtime, devices in groups.items():
        found = re.search(r'\.iOS-(\d+)-(\d+)', runtime)
        if not found or int(found[1]) < 17:
            continue
        for device in devices:
            name = device['name']
            if not name.startswith('iPad') or not device.get('isAvailable'):
                continue
            choices.append((('M4' in name, 'Pro' in name, int(found[1]), int(found[2]), '11-inch' in name),device))
    return [d for _, d in sorted(choices, key=lambda x:x[0], reverse=True)]


def saved_preferences(file):
    try:
        rows = json.loads(file.read_text())['state']['plannerSettings']
        return any(row.get('id') == 'preferences' for row in rows)
    except (OSError, KeyError, ValueError, TypeError):
        return False


def main():
    if sys.platform != 'darwin' or os.environ.get('NONG_RUNNER_KIND') != 'github-hosted':
        raise SystemExit('Use an ephemeral GitHub-hosted Mac. This test expects a fresh simulator.')
    ART.mkdir(parents=True, exist_ok=True)
    choices = available_devices(json.loads(sim('list','devices','available','-j'))['devices'])
    if not choices:
        raise SystemExit('No compatible iPad simulator on this runner. Check Xcode runtimes.')
    device = choices[0]
    udid = device['udid']
    print('Selected simulator:',device['name'],flush=True)
    (ART/'model.txt').write_text(device['name']+'\n')
    with tempfile.TemporaryDirectory(prefix='nong-sim-') as derived:
        subprocess.run(['xcodebuild','-project','NongPlanner.xcodeproj','-scheme','NongPlanner',
                        '-configuration','Debug','-sdk','iphonesimulator','-destination','id='+udid,
                        '-derivedDataPath',derived,'build'],
                        cwd=IOS,check=True,timeout=780)
        app = Path(derived)/'Build/Products/Debug-iphonesimulator/NongPlanner.app'
        bundle = plistlib.loads((app/'Info.plist').read_bytes())['CFBundleIdentifier']
        try:
            sim('bootstatus',udid,'-b',timeout=240)
            sim('install',udid,str(app))
            data = Path(sim('get_app_container',udid,bundle,'data'))
            file = data/'Library/Application Support/planner.json'
            if file.exists():
                raise RuntimeError('Expected a new simulator without previous records.')
            sim('launch',udid,bundle)
            for _ in range(75):
                if saved_preferences(file):
                    break
                time.sleep(1)
            else:
                raise RuntimeError('WebView did not persist initial planner preferences within 75 s.')
            time.sleep(2)
            sim('io',udid,'screenshot',str(ART/'first-launch.png'))
            sim('terminate',udid,bundle)
            sim('launch',udid,bundle)
            time.sleep(6)
            sim('io',udid,'screenshot',str(ART/'relaunch.png'))
            sim('terminate',udid,bundle)
            if not saved_preferences(file):
                raise RuntimeError('Missing local preferences after relaunch.')
            print('Simulator started twice and the initial preferences persisted.')
        except Exception:
            subprocess.run(['xcrun','simctl','io',udid,'screenshot',str(ART/'failure.png')],timeout=30,check=False)
            raise
        finally:
            subprocess.run(['xcrun','simctl','shutdown',udid],timeout=60,check=False)


if __name__ == '__main__':
    main()
