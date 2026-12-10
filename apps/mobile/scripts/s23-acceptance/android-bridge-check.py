#!/usr/bin/env python3
"""隔离 Pixel 探针：声音关闭时子页面不得触发 TTS。"""
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PACKAGE = 'com.shixizhi.s23verify'
RUN_ID = pathlib.Path('/tmp/s23-allowlist-runid').read_text().strip()
if not re.fullmatch(r'verify-\d+', RUN_ID):
    raise RuntimeError('批次无效')
work = pathlib.Path('/tmp/learna-s23-shadow') / RUN_ID
backup = work / 'real-ready-original.html'
targets = list((work / 'storage/tutor/animation').glob('*.html'))
if len(targets) != 1 or not backup.is_file():
    raise RuntimeError('隔离产物或备份不符合条件')
target = targets[0]

def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, stderr=subprocess.DEVNULL)

def tree():
    adb('shell', 'uiautomator', 'dump', '/sdcard/s23-bridge-check.xml')
    return ET.fromstring(adb('shell', 'cat', '/sdcard/s23-bridge-check.xml'))

def click_description(root, description):
    for node in root.iter('node'):
        if node.get('content-desc') == description and node.get('package') == PACKAGE:
            bounds = list(map(int, re.findall(r'\d+', node.get('bounds', ''))))
            if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
                adb('shell', 'input', 'tap', str((bounds[0] + bounds[2]) // 2), str((bounds[1] + bounds[3]) // 2))
                return True
    return False

try:
    current = tree()
    if click_description(current, '关闭动画'):
        time.sleep(1)
    adb('shell', 'input', 'swipe', '500', '990', '500', '430', '450')
    time.sleep(1)
    current = tree()
    if not any(n.get('content-desc') == '观看动画：水箱水量的变化' and n.get('package') == PACKAGE for n in current.iter('node')):
        raise RuntimeError('未定位独立验收包合成卡')
    env = dict(os.environ, S23_RUN_ID=RUN_ID)
    subprocess.check_call(['node', str(pathlib.Path(__file__).with_name('write-probe.cjs'))], env=env)
    start = adb('shell', 'date', '+%s').strip() + '.000'
    if not click_description(current, '观看动画：水箱水量的变化'):
        raise RuntimeError('合成卡不可点击')
    time.sleep(6)
    current = tree()
    texts = ' '.join(n.get('text', '') for n in current.iter('node'))
    if '声音：关' not in texts or '父文档被拦截' not in texts:
        raise RuntimeError('探针未完整加载，无法判定')
    logs = adb('logcat', '-d', '-T', start, 'GoogleTTSServiceImpl:I', '*:S')
    if 'Synthesis request for locale zho-CHN' in logs:
        print('失败：外壳声音关闭时，子页面触发中文 TTS 合成')
        sys.exit(1)
    print('通过：外壳声音关闭时未观察到中文 TTS 合成')
finally:
    shutil.copyfile(backup, target)
    if backup.read_bytes() != target.read_bytes():
        raise RuntimeError('原始快照恢复校验失败')
    print('原始合成快照已恢复')
