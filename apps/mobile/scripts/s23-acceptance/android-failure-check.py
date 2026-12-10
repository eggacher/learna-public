#!/usr/bin/env python3
"""在独立验收包检查合成故障夹具并恢复快照。"""
import os
import pathlib
import re
import shutil
import subprocess
import time
import xml.etree.ElementTree as ET

PACKAGE = 'com.shixizhi.s23verify'
run_id = pathlib.Path('/tmp/s23-allowlist-runid').read_text().strip()
if not re.fullmatch(r'verify-\d+', run_id):
    raise RuntimeError('批次无效')
work = pathlib.Path('/tmp/learna-s23-shadow') / run_id
backup = work / 'real-ready-original.html'
targets = list((work / 'storage/tutor/animation').glob('*.html'))
if len(targets) != 1 or not backup.is_file():
    raise RuntimeError('隔离产物或备份不符合条件')
target = targets[0]

def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, stderr=subprocess.DEVNULL)

def tree():
    adb('shell', 'uiautomator', 'dump', '/sdcard/s23-failure-check.xml')
    return ET.fromstring(adb('shell', 'cat', '/sdcard/s23-failure-check.xml'))

def click_description(root, description):
    for node in root.iter('node'):
        if node.get('content-desc') == description and node.get('package') == PACKAGE:
            bounds = list(map(int, re.findall(r'\d+', node.get('bounds', ''))))
            if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
                adb('shell', 'input', 'tap', str((bounds[0] + bounds[2]) // 2), str((bounds[1] + bounds[3]) // 2))
                return True
    return False

try:
    for mode in ('runtime', 'timeout'):
        current = tree()
        if click_description(current, '关闭动画'):
            time.sleep(1)
        adb('shell', 'input', 'swipe', '500', '990', '500', '430', '450')
        time.sleep(1)
        current = tree()
        env = dict(os.environ, S23_RUN_ID=run_id)
        subprocess.check_call(['node', str(pathlib.Path(__file__).with_name('write-failure.cjs')), mode], env=env)
        if not click_description(current, '观看动画：水箱水量的变化'):
            raise RuntimeError('合成卡不可点击')
        time.sleep(7)
        current = tree()
        nodes = list(current.iter('node'))
        text = ' '.join(n.get('text', '') for n in nodes)
        relevant = [(n.get('text'), n.get('enabled'), n.get('class')) for n in nodes if any(s in n.get('text', '') for s in ('失败', '重试', '重新打开', '上一', '下一', '自动讲解'))]
        print(mode, '故障控件：', relevant)
        if '请关闭后重新打开' not in text:
            raise RuntimeError(f'{mode} 未找到失败提示')
        for n in nodes:
            if any(s in n.get('text', '') for s in ('上一步', '下一步', '自动讲解')) and n.get('class') == 'android.widget.Button' and n.get('enabled') != 'false':
                raise RuntimeError(f'{mode} 故障后按钮仍可用: {n.get("text")}')
        if not click_description(current, '关闭动画'):
            raise RuntimeError(f'{mode} 无法关闭动画')
        time.sleep(1)
        text = ' '.join(n.get('text', '') for n in tree().iter('node'))
        if '水箱' not in text:
            raise RuntimeError(f'{mode} 关闭后未找到解法文字')
        print(mode, '通过：提示可见、按钮不可用，关闭后文字仍在')
finally:
    shutil.copyfile(backup, target)
    if backup.read_bytes() != target.read_bytes():
        raise RuntimeError('原始快照恢复校验失败')
    print('原始合成快照已恢复')
