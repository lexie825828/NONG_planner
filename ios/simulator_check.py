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
            choices.append((('Pro' in name, 'M4' in name, int(found[1]), int(found[2]), '11-inch' in name),device))
    return [d for _, d in sorted(choices, key=lambda x:x[0], reverse=True)]


def saved_preferences(file):
    try:
        rows = json.loads(file.read_text())['state']['plannerSettings']
        return any(row.get('id') == 'preferences' for row in rows)
    except (OSError, KeyError, ValueError, TypeError):
        return False


def exercise(udid, app, target):
    bundle = plistlib.loads((app/'Info.plist').read_bytes())['CFBundleIdentifier']
    info=plistlib.loads((app/'Info.plist').read_bytes())
    assert info['NSSpeechRecognitionUsageDescription'] and info['NSMicrophoneUsageDescription']
    sim('install',udid,str(app))
    data = Path(sim('get_app_container',udid,bundle,'data'))
    file = data/'Library/Application Support/planner.json'
    if file.exists():
        raise RuntimeError('Not a fresh installation')
    # Existing v0.8 on-device format. Seed only synthetic records on the disposable runner.
    legacy={key:[] for key in 'tasks projects habits checkins reviews goals notes messages sessions diaries memories weekTodos plannerSettings'.split()}
    legacy['memories']=[{'id':'legacy-test','text':'offline upgrade fixture'}]
    file.parent.mkdir(parents=True,exist_ok=True)
    file.write_text(json.dumps(dict(state=legacy,revision=7,dirty=False)))
    for phase in ['first','relaunch','preview']:
        marker = data / 'Library/Caches' / ('nong-'+phase+'.txt')
        env = dict(os.environ, SIMCTL_CHILD_NONG_SMOKE=phase)
        # Launch the preview view with our own flag. Setting Xcode's host flag
        # on an ordinary app can cause SwiftUI to wait for a missing preview host.
        if phase=='preview':
            original=file.read_bytes()
            original_ink=next((file.parent/'InkBook').glob('*.ink')).read_bytes()
        subprocess.run(['xcrun','simctl','launch',udid,bundle],check=True,env=env,timeout=100)
        for _ in range(85):
            if marker.exists():
                break
            time.sleep(1)
        time.sleep(2)
        shot=ART/(target+'-'+phase+'.png')
        sim('io',udid,'screenshot',str(shot))
        if not marker.exists():
            print('app data:',file.exists(),flush=True)
            subprocess.run(['xcrun','simctl','spawn',udid,'log','show','--last','3m','--style','compact',
                '--predicate','process CONTAINS[c] "Nong" AND (messageType == error OR messageType == fault)'],timeout=40,check=False)
            raise RuntimeError('No ready signal: '+phase)
        if marker.read_text()!='ok':
            raise RuntimeError(marker.read_text()[:700])
        subprocess.run(['xcrun','swift',str(IOS/'check_screenshot.swift'),str(shot)],check=True,timeout=120)
        if phase!='preview' and (not saved_preferences(file) or not any(
                t.get('title')=='Nong Planner 2024' for t in json.loads(file.read_text())['state']['tasks'])):
            raise RuntimeError('Missing saved record: '+phase)
        if json.loads(file.read_text())['state']['memories'] != legacy['memories']:
            raise RuntimeError('Legacy memory lost')
        if phase=='relaunch' and not (file.parent/'vault.json').is_file():
            raise RuntimeError('Missing on-device backup index')
        inks=list((file.parent/'InkBook').glob('*.ink'))
        if len(inks)!=1 or inks[0].stat().st_size<300:
            raise RuntimeError('Missing ink after '+phase)
        if phase=='preview' and inks[0].read_bytes()!=original_ink:
            raise RuntimeError('Preview modified ink')
        if phase!='preview':
            assert not any(row['messages'] for row in json.loads(file.read_text())['state']['sessions'])
            print('Round nib, real lift coordinate, dots, repeated strokes, undo/redo, eraser return and no auto-send verified',flush=True)
        print('Ink verified:',target,phase,flush=True)
        sim('terminate',udid,bundle)
        print(target,phase,'passed',flush=True)
        if phase=='preview' and file.read_bytes()!=original:
            raise RuntimeError('Preview modified app data')
    sim('uninstall',udid,bundle)


def build(udid,target,derived):
    cwd=IOS
    args=['-project','NongPlanner.xcodeproj','-scheme','NongPlanner']
    if target=='swiftpm':
        cwd=IOS/'NongPlanner.swiftpm'
        # Use the package name directly. A cold Xcode scheme listing can
        # take several minutes before the actual simulator build even starts.
        args=['-scheme','NongPlanner']
    subprocess.run(['xcodebuild',*args,'-configuration','Debug','-sdk','iphonesimulator',
                    '-destination','id='+udid,'-derivedDataPath',str(derived),'build'],
                    cwd=cwd,check=True,timeout=780)
    return next((derived/'Build/Products/Debug-iphonesimulator').glob('*.app'))


def main():
    if sys.platform != 'darwin' or os.environ.get('NONG_RUNNER_KIND') != 'github-hosted':
        raise SystemExit('Use an ephemeral GitHub-hosted Mac. This test expects a fresh simulator.')
    ART.mkdir(parents=True, exist_ok=True)
    choices = available_devices(json.loads(sim('list','devices','available','-j'))['devices'])
    if not choices:
        raise SystemExit('No compatible iPad simulator on this runner. Check Xcode runtimes.')
    device = choices[0]
    udid = device['udid']
    runtime=next(k for k,v in json.loads(sim('list','devices','available','-j'))['devices'].items()
                 if any(d['udid']==udid for d in v))
    if not ('Pro' in device['name'] and 'M4' in device['name']):
        models=json.loads(sim('list','devicetypes','-j'))['devicetypes']
        pro=next((m for m in models if 'iPad Pro 11-inch (M4)' in m['name']),None)
        if pro:
            udid=sim('create',pro['name'],pro['identifier'],runtime)
            device=pro
    print('Selected simulator:',device['name'],runtime,flush=True)
    (ART/'model.txt').write_text(device['name']+'\n'+runtime+'\n')
    with tempfile.TemporaryDirectory(prefix='nong-sim-') as derived:
        try:
            sim('bootstatus',udid,'-b',timeout=480)
            failures=[]
            for target in ['swiftpm','xcode']:
                try:
                    app=build(udid,target,Path(derived)/target)
                    exercise(udid,app,target)
                    if target=='xcode':
                        result=Path(derived)/'pen.xcresult'
                        try:
                            subprocess.run(['xcodebuild','-project','NongPlanner.xcodeproj','-scheme','NongPlanner',
                                '-destination','id='+udid,'-derivedDataPath',str(Path(derived)/target),
                                '-resultBundlePath',str(result),'-parallel-testing-enabled','NO',
                                '-only-testing:PenUITests','test'],cwd=IOS,check=True,timeout=450)
                        finally:
                            (ART/'ui').mkdir(exist_ok=True)
                            sim('io',udid,'screenshot',str(ART/'ui'/'touch-screen.png'))
                            subprocess.run(['xcrun','xcresulttool','export','attachments','--path',str(result),
                                '--output-path',str(ART/'touch')],check=False,timeout=60)
                        print('Finger drag, tap, undo and redo passed',flush=True)
                except Exception as error:
                    failures.append(target)
                    print(target,'check failed:',str(error)[:900],flush=True)
                    subprocess.run(['xcrun','simctl','io',udid,'screenshot',str(ART/(target+'-failure.png'))],timeout=30,check=False)
                    if target=='swiftpm':
                        subprocess.run(['xcrun','simctl','uninstall',udid,'com.lexie825828.nongplanner'],timeout=60,check=False)
            if failures:
                raise RuntimeError('Failed targets: '+','.join(failures))
        except Exception:
            subprocess.run(['xcrun','simctl','io',udid,'screenshot',str(ART/'failure.png')],timeout=30,check=False)
            raise
        finally:
            subprocess.run(['xcrun','simctl','shutdown',udid],timeout=60,check=False)


if __name__ == '__main__':
    main()
