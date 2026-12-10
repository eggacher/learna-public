"""识别计算练习说明；标题兜底仅用于待复核候选。"""

from .ocr_engine import OcrLine


def is_calculation_instruction(line: OcrLine) -> bool:
    return line.text.lstrip().startswith('计算')


def is_calculation_section(line: OcrLine) -> bool:
    return line.text.strip().startswith('强化训练')
