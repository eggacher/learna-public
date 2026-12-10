"""生成候选题框预览和待确认清单；输出不得用作正式题图。"""

import argparse
import json
from pathlib import Path
import sys

import cv2
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.ocr_engine import OcrEngine
from app.segment_api import _segment
from app.utils.visualizer import render_benchmark_overlay


def main() -> None:
    parser = argparse.ArgumentParser(description='输出需要人工复核的题框预览')
    parser.add_argument('--image', type=Path, required=True)
    parser.add_argument('--output-dir', type=Path, required=True)
    args = parser.parse_args()
    image = cv2.imread(str(args.image))
    if image is None:
        raise FileNotFoundError('图片无法读取')
    args.output_dir.mkdir(parents=True, exist_ok=False)
    result = _segment(OcrEngine(), image)
    split_parents = {item['parent_label'] for item in result['continuation_suggestions']}
    questions = [
        {'label': item['label'], 'content_regions': [{'box': box} for box in item['regions']]}
        for item in result['questions'] if item['label'] not in split_parents
    ]
    questions.extend({
        'label': item['label'], 'content_regions': [{'box': item['region']}],
    } for item in result['continuation_suggestions'])
    annotated = render_benchmark_overlay(image, questions)
    canvas = Image.new('RGB', (annotated.width, annotated.height + 42), 'white')
    canvas.paste(annotated, (0, 42))
    font_path = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
    font = ImageFont.truetype(font_path, 20) if Path(font_path).exists() else ImageFont.load_default()
    ImageDraw.Draw(canvas).text((10, 8), '待复核：题框和未归属区域尚未确认', fill='red', font=font)
    canvas.save(args.output_dir / 'preview.png')
    (args.output_dir / 'candidates.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(f'预览候选 {len(questions)} 个，未归属区域 {len(result["unassigned"])} 个，状态 {result["status"]}')


if __name__ == '__main__':
    main()
