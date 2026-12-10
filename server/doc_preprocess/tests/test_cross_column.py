"""跨栏线索只能生成建议，未确认的孤立区域继续保留。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.cross_column import promote_associations, promote_continuations, suggest_continuations, suggest_cross_column
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.segmenter import QuestionProposal, SegmentationProposal


class CrossColumnTests(unittest.TestCase):
    def test_suggests_but_does_not_claim_orphan_region(self):
        lines = [
            OcrLine('15.如图所示', 0.9, (20, 300, 250, 320)),
            OcrLine('图中文字', 0.9, (550, 50, 700, 70)),
            OcrLine('16.下一题', 0.9, (550, 200, 700, 220)),
        ]
        suggestions = suggest_cross_column(lines, 1000, 500, ColumnCandidate(500, (0,), (1, 2), ()))
        self.assertEqual(len(suggestions), 1)
        self.assertEqual(suggestions[0].label, '15')
        self.assertEqual(suggestions[0].region, (500, 0, 1000, 200))

    def test_no_figure_reference_produces_no_association(self):
        lines = [
            OcrLine('15.计算', 0.9, (20, 300, 250, 320)),
            OcrLine('其他文字', 0.9, (550, 50, 700, 70)),
            OcrLine('16.下一题', 0.9, (550, 200, 700, 220)),
        ]
        self.assertEqual(suggest_cross_column(lines, 1000, 500, ColumnCandidate(500, (0,), (1, 2), ())), [])

    def test_association_becomes_second_region_and_preserves_unassigned(self):
        lines = [OcrLine('15.如图所示', .9, (20, 300, 250, 320)),
                 OcrLine('图中文字', .9, (550, 50, 700, 70)),
                 OcrLine('16.下一题', .9, (550, 200, 700, 220))]
        columns = ColumnCandidate(500, (0,), (1, 2), ())
        proposal = SegmentationProposal(
            (QuestionProposal('15', ((0, 300, 500, 500),), ()),
             QuestionProposal('16', ((500, 200, 1000, 500),), ())),
            ((500, 0, 1000, 200),), ('待确认',),
        )
        associations = suggest_cross_column(lines, 1000, 500, columns)
        result, remaining = promote_associations(proposal, associations)
        self.assertEqual(result.questions[0].regions, ((0, 300, 500, 500), (500, 0, 1000, 200)))
        self.assertEqual(result.unassigned, proposal.unassigned)
        self.assertEqual(remaining, [])

    def test_association_with_missing_parent_remains_suggestion(self):
        lines = [OcrLine('15.如图所示', .9, (20, 300, 250, 320)),
                 OcrLine('图中文字', .9, (550, 50, 700, 70)),
                 OcrLine('16.下一题', .9, (550, 200, 700, 220))]
        associations = suggest_cross_column(lines, 1000, 500, ColumnCandidate(500, (0,), (1, 2), ()))
        proposal = SegmentationProposal((), ((500, 0, 1000, 200),), ('待确认',))
        result, remaining = promote_associations(proposal, associations)
        self.assertEqual(result, proposal)
        self.assertEqual(remaining, associations)

    def test_section_heading_limits_suggestion_not_original_orphan(self):
        lines = [
            OcrLine('15.如图所示', 0.9, (20, 300, 250, 320)),
            OcrLine('图中文字', 0.9, (550, 50, 700, 70)),
            OcrLine('综合题', 0.9, (550, 150, 700, 170)),
            OcrLine('16.下一题', 0.9, (550, 200, 700, 220)),
        ]
        suggestions = suggest_cross_column(lines, 1000, 500, ColumnCandidate(500, (0,), (1, 2, 3), ()))
        self.assertEqual(suggestions[0].region, (500, 0, 1000, 150))

    def test_contiguous_calculation_subquestions_are_only_suggested(self):
        lines = [
            OcrLine('7.计算', 0.9, (20, 300, 150, 320)),
            OcrLine('(1) 算式', 0.9, (30, 340, 150, 360)),
            OcrLine('(2) 算式', 0.9, (520, 40, 700, 60)),
            OcrLine('(3) 算式', 0.9, (520, 100, 700, 120)),
            OcrLine('(4) 算式', 0.9, (520, 160, 700, 180)),
            OcrLine('8.下一题', 0.9, (520, 230, 700, 250)),
        ]
        columns = ColumnCandidate(500, (0, 1), (2, 3, 4, 5), ())
        suggestions = suggest_continuations(lines, 1000, 500, columns)
        self.assertEqual([item.label for item in suggestions], ['7(1)', '7(2)', '7(3)', '7(4)'])
        self.assertTrue(all(item.parent_label == '7' for item in suggestions))
        self.assertTrue(all(item.region[3] <= 230 for item in suggestions[1:]))

    def test_continuation_candidates_replace_only_their_parent_and_preserve_ambiguous_areas(self):
        lines = [
            OcrLine('7.计算', .9, (20, 300, 150, 320)),
            OcrLine('(1) 算式', .9, (30, 340, 150, 360)),
            OcrLine('(2) 算式', .9, (520, 40, 700, 60)),
            OcrLine('(3) 算式', .9, (520, 100, 700, 120)),
            OcrLine('(4) 算式', .9, (520, 160, 700, 180)),
            OcrLine('8.下一题', .9, (520, 230, 700, 250)),
        ]
        columns = ColumnCandidate(500, (0, 1), (2, 3, 4, 5), ())
        parent = QuestionProposal('7', ((0, 300, 500, 500),), ())
        other = QuestionProposal('8', ((500, 230, 1000, 500),), ())
        proposal = SegmentationProposal((parent, other), ((500, 0, 1000, 230),), ('待确认',))
        suggestions = suggest_continuations(lines, 1000, 500, columns)
        result, remaining = promote_continuations(proposal, suggestions, lines, columns)
        self.assertEqual([question.label for question in result.questions], ['7(1)', '7(2)', '7(3)', '7(4)', '8'])
        self.assertIn(parent.regions[0], result.unassigned)
        self.assertIn((500, 0, 1000, 230), result.unassigned)
        self.assertTrue(all(question.materials for question in result.questions[:4]))
        # 题号 OCR 行可能没有覆盖高于它的分数分子，后续小问保留额外交界。
        self.assertLess(result.questions[2].regions[0][1], suggestions[2].region[1])
        self.assertGreater(result.questions[1].regions[0][3], result.questions[2].regions[0][1])
        self.assertEqual(remaining, [])

    def test_incomplete_continuation_cannot_replace_parent(self):
        proposal = SegmentationProposal((QuestionProposal('7', ((0, 300, 500, 500),), ()),), (), ('待确认',))
        result, remaining = promote_continuations(proposal, [], [], ColumnCandidate(500, (), (), ()))
        self.assertEqual(result, proposal)
        self.assertEqual(remaining, [])

    def test_nonconsecutive_subquestions_do_not_attach(self):
        lines = [
            OcrLine('7.计算', 0.9, (20, 300, 150, 320)),
            OcrLine('(1) 算式', 0.9, (30, 340, 150, 360)),
            OcrLine('(3) 算式', 0.9, (520, 40, 700, 60)),
            OcrLine('8.下一题', 0.9, (520, 230, 700, 250)),
        ]
        self.assertEqual(suggest_continuations(lines, 1000, 500, ColumnCandidate(500, (0, 1), (2, 3), ())), [])

    def test_separate_major_marker_and_adjacent_stem_support_cross_column_questions(self):
        lines = [
            OcrLine('13.', .95, (20, 300, 50, 320)),
            OcrLine('某小组乘车出发求距离', .95, (48, 292, 400, 322)),
            OcrLine('(1) 距离是多少', .95, (30, 400, 400, 425)),
            OcrLine('(2) 求耗油量', .95, (520, 40, 800, 70)),
            OcrLine('14.下一题', .95, (520, 230, 800, 250)),
        ]
        columns = ColumnCandidate(500, (0, 1, 2), (3, 4), ())
        self.assertEqual([item.label for item in suggest_continuations(lines, 1000, 500, columns)],
                         ['13(1)', '13(2)'])

    def test_bare_major_without_adjacent_stem_does_not_create_continuation(self):
        lines = [OcrLine('13.', .95, (20, 300, 50, 320)),
                 OcrLine('(1) 距离', .95, (30, 400, 400, 425)),
                 OcrLine('(2) 算式', .95, (520, 40, 800, 70)),
                 OcrLine('14.下一题', .95, (520, 230, 800, 250))]
        self.assertEqual(suggest_continuations(lines, 1000, 500, ColumnCandidate(500, (0, 1), (2, 3), ())), [])

    def test_reset_left_subquestion_numbers_do_not_attach_after_missing_major(self):
        lines = [
            OcrLine('12.计算', .9, (20, 100, 400, 120)),
            OcrLine('(1) 算式', .9, (30, 140, 400, 160)),
            OcrLine('(2) 算式', .9, (30, 200, 400, 220)),
            OcrLine('(1) 另一题', .9, (30, 350, 400, 370)),
            OcrLine('(2) 另一题续问', .9, (520, 40, 800, 60)),
            OcrLine('14.下一题', .9, (520, 200, 800, 220)),
        ]
        columns = ColumnCandidate(500, (0, 1, 2, 3), (4, 5), ())
        self.assertEqual(suggest_continuations(lines, 1000, 500, columns), [])

    def test_standalone_marker_leaves_more_space_above_possible_fraction(self):
        lines = [
            OcrLine('7.计算', 0.9, (20, 300, 150, 320)),
            OcrLine('(1) 算式', 0.9, (30, 340, 150, 360)),
            OcrLine('(2) 算式', 0.9, (520, 40, 700, 60)),
            OcrLine('(3)', 0.9, (520, 100, 550, 120)),
            OcrLine('(4)7.8+2', 0.9, (520, 160, 700, 180)),
            OcrLine('8.下一题', 0.9, (520, 230, 700, 250)),
        ]
        suggestions = suggest_continuations(lines, 1000, 500, ColumnCandidate(500, (0, 1), (2, 3, 4, 5), ()))
        self.assertEqual(suggestions[1].region[3], 90)
        self.assertEqual(suggestions[2].region[3], 158)


if __name__ == '__main__':
    unittest.main()
