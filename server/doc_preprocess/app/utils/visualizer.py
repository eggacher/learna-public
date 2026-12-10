"""
对标风格切题可视化标注图生成器
特性：
1. 3px 鲜艳彩色实线圆角外框；
2. 上浮式胶囊徽章 (Floating Tab Badge)，绝不遮挡原题开头的题号或首行文字；
3. 跨栏题同色联动标注。
"""

import os
from typing import List, Tuple
from PIL import Image, ImageDraw, ImageFont
import numpy as np

# 优雅的对比调色盘（对标 UI 规范）
PALETTE: List[Tuple[int, int, int]] = [
    (225, 27, 85),   # 0: 亮粉红
    (30, 136, 229),  # 1: 活力蓝
    (0, 137, 123),   # 2: 翠绿/深青
    (67, 160, 71),   # 3: 鲜绿
    (94, 53, 177),   # 4: 靛青紫
    (251, 140, 0),   # 5: 活力橙 (常用于跨栏或复合题)
    (142, 36, 170),  # 6: 紫罗兰
    (0, 172, 193),   # 7: 蓝青色
    (230, 81, 0),    # 8: 深橙
    (46, 125, 50),   # 9: 墨绿
]


def _get_font(size: int = 22) -> ImageFont.FreeTypeFont:
    """尝试加载系统常见中文字体，若无则回退默认字体"""
    font_candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    ]
    for p in font_candidates:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                continue
    return ImageFont.load_default()


def render_benchmark_overlay(
    cv2_img: np.ndarray,
    questions: List[dict],
    line_width: int = 3,
    radius: int = 8,
) -> Image.Image:
    """
    在增强底图上绘制高精切题标注框与上浮式徽章
    """
    # 转为 RGB PIL 图像
    if len(cv2_img.shape) == 3 and cv2_img.shape[2] == 3:
        pil_img = Image.fromarray(cv2_img[:, :, ::-1])
    else:
        pil_img = Image.fromarray(cv2_img).convert("RGB")

    draw = ImageDraw.Draw(pil_img)
    font = _get_font(22)

    for idx, q in enumerate(questions):
        color = PALETTE[idx % len(PALETTE)]
        label = f" {q.get('label', str(idx + 1))} "
        regions = q.get("content_regions", [])

        for r_idx, reg in enumerate(regions):
            box = reg.get("box", [])
            if len(box) != 4:
                continue
            x1, y1, x2, y2 = box

            # 1. 绘制 3px 圆角实线边框
            draw.rounded_rectangle([x1, y1, x2, y2], radius=radius, outline=color, width=line_width)

            # 2. 计算 Badge 文字尺寸
            bbox = font.getbbox(label)
            text_w = bbox[2] - bbox[0]
            text_h = bbox[3] - bbox[1]

            badge_w = text_w + 18
            badge_h = text_h + 10

            # 3. 计算 Badge 位置（首选上浮式，顶部无留白时内嵌）
            reg_type = reg.get("region_type", "full")
            if y1 > 35 and reg_type != "illustration_and_answer":
                # 上浮式：悬挂于上边框之上
                bx1 = x1 + 8
                by1 = y1 - badge_h + 6
            else:
                # 框内空白区内嵌
                bx1 = x1 + 10
                by1 = y1 + 10

            bx2 = bx1 + badge_w
            by2 = by1 + badge_h

            # 4. 绘制实心色块与纯白粗体文字
            draw.rounded_rectangle([bx1, by1, bx2, by2], radius=6, fill=color)
            tx = bx1 + 9 - bbox[0]
            ty = by1 + 5 - bbox[1]
            draw.text((tx, ty), label, fill=(255, 255, 255), font=font)

    return pil_img
