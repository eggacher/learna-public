"""对照两次离线题框诊断；只比较同一对题号，不把数量变化当作准确率。"""

import argparse
import json
from pathlib import Path


def compare_audits(before: dict, after: dict) -> dict:
    """统计可一一匹配的题间边界及 OCR 漏检导致的不可比较项。"""
    def by_pair(document: dict) -> dict:
        pairs = {}
        for boundary in document['boundaries']:
            pair = (boundary['previous_label'], boundary['next_label'])
            if pair in pairs:
                raise ValueError(f'相邻题号不唯一，无法可靠匹配：{pair}')
            pairs[pair] = bool(boundary['crossing_components'])
        return pairs

    first = by_pair(before)
    second = by_pair(after)
    common = sorted(first.keys() & second.keys())
    return {
        'matched_count': len(common),
        'crossing_in_both': sum(first[pair] and second[pair] for pair in common),
        'crossing_only_before': sum(first[pair] and not second[pair] for pair in common),
        'crossing_only_after': sum(not first[pair] and second[pair] for pair in common),
        'crossing_in_neither': sum(not first[pair] and not second[pair] for pair in common),
        'only_before': sorted(first.keys() - second.keys()),
        'only_after': sorted(second.keys() - first.keys()),
        'warning': '只比较题号一致的交界是否穿过连通墨迹；未检出不等于正确，题框变化或插值也会改变结果。',
    }


def main() -> None:
    parser = argparse.ArgumentParser(description='对比两次题框边界诊断')
    parser.add_argument('before', type=Path)
    parser.add_argument('after', type=Path)
    args = parser.parse_args()
    before = json.loads(args.before.read_text(encoding='utf-8'))
    after = json.loads(args.after.read_text(encoding='utf-8'))
    print(json.dumps(compare_audits(before, after), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
