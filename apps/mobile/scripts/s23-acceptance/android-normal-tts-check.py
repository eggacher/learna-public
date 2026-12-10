#!/usr/bin/env python3
"""独立验收包真实合成卡的正常朗读正对照。"""
import re
import subprocess
import time
import xml.etree.ElementTree as ET


def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, stderr=subprocess.DEVNULL)


def tree():
    adb('shell', 'uiautomator', 'dump', '/sdcard/s23-normal.xml')
    return ET.fromstring(adb('shell', 'cat', '/sdcard/s23-normal.xml'))


def click(root, *, description=None, text_contains=None):
    for node in root.iter('node'):
        if node.get('package') != 'com.shixizhi.s23verify':
            continue
        if description is not None and node.get('content-desc') != description:
            continue
        if text_contains is not None and text_contains not in node.get('text', ''):
            continue
        bounds = list(map(int, re.findall(r'\d+', node.get('bounds', ''))))
        if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
            adb('shell', 'input', 'tap', str((bounds[0] + bounds[2]) // 2), str((bounds[1] + bounds[3]) // 2))
            return
    raise RuntimeError(f'未找到控件：{description or text_contains}')

click(tree(), description='关闭动画')
time.sleep(1)
adb('shell', 'input', 'swipe', '500', '990', '500', '430', '450')
time.sleep(1)
click(tree(), description='观看动画：水箱水量的变化')
time.sleep(5)
current = tree()
texts = ' '.join(n.get('text', '') for n in current.iter('node'))
if '声音：关' not in texts or '水箱' not in texts:
    raise RuntimeError('真实合成卡未正常加载')
start = adb('shell', 'date', '+%s').strip() + '.000'
click(current, text_contains='声音：关')
time.sleep(5)
logs = adb('logcat', '-d', '-T', start, 'GoogleTTSServiceImpl:I', '*:S')
if 'Synthesis request for locale zho-CHN' not in logs:
    raise RuntimeError('打开声音后未观察到中文 TTS 合成，不能证明桥仍可用')
print('通过：真实合成卡点击开启声音后观察到中文 TTS 合成')
