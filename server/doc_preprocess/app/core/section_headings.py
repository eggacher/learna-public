"""识别版面栏目标题候选，不将其作为题目或自动丢弃。"""


def is_section_heading(text: str) -> bool:
    return text.lstrip().startswith(('知识点', '易错点', '基础题', '中档题', '综合题', '提高题', '拓展题', '以题明法'))
