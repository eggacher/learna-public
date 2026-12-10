"""读取离线题框结果，输出相邻题边界穿过墨迹的诊断。"""

import argparse
from dataclasses import asdict
import json
from pathlib import Path
import sys

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.row_boundary_audit import audit_row_boundaries
from app.core.segmenter import QuestionProposal


def main() -> None:
    parser = argparse.ArgumentParser(description='检查同栏相邻题的水平边界是否穿过墨迹')
    parser.add_argument('image', type=Path, help='题框所对应的增强图')
    parser.add_argument('proposal', type=Path, help='包含 questions 和 regions 的离线结果 JSON')
    parser.add_argument('--output', type=Path, help='将诊断结果写入此 JSON 文件')
    arguments = parser.parse_args()
    image = cv2.imread(str(arguments.image), cv2.IMREAD_COLOR)
    if image is None:
        parser.error('无法读取图片')
    document = json.loads(arguments.proposal.read_text(encoding='utf-8'))
    height, width = image.shape[:2]
    if ('width' in document and document['width'] != width
            or 'height' in document and document['height'] != height):
        parser.error('图片尺寸与题框结果不一致')
    questions = tuple(QuestionProposal(item['label'], tuple(tuple(box) for box in item['regions']), ())
                      for item in document['questions'])
    audits = audit_row_boundaries(image, questions)
    result = {
        'width': width,
        'height': height,
        'boundary_count': len(audits),
        'crossing_boundary_count': sum(bool(audit.crossing_components) for audit in audits),
        'warning': '仅检测边界穿过的连通墨迹；未检出不代表题框正确，也不能据此判断笔迹归属。',
        'boundaries': [asdict(audit) for audit in audits],
    }
    rendered = json.dumps(result, ensure_ascii=False, indent=2)
    if arguments.output:
        arguments.output.write_text(rendered + '\n', encoding='utf-8')
    else:
        print(rendered)


if __name__ == '__main__':
    main()
