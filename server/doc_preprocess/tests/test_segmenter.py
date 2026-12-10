"""候选分题应保留共同材料与孤立区域，不能被当作已确认规划。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.layout_candidates import ColumnCandidate
from app.core.ocr_engine import OcrLine
from app.core.segmenter import propose_segments, propose_single_column


class SegmentationTests(unittest.TestCase):
    def test_separate_original_question_from_later_worked_example(self):
        lines = [
            OcrLine('12.已知条件求值', .95, (27, 598, 421, 625)),
            OcrLine('孩子的作答', .9, (30, 700, 300, 790)),
            OcrLine('以题明法', .99, (47, 835, 173, 881)),
            OcrLine('【教材母题】填空', .99, (36, 898, 425, 922)),
            OcrLine('(1) 算式', .9, (37, 954, 325, 980)),
            OcrLine('(2) 算式', .9, (35, 981, 298, 1006)),
            OcrLine('(3) 算式', .9, (34, 1008, 385, 1029)),
            OcrLine('(4) 算式', .9, (33, 1030, 347, 1066)),
            OcrLine('13.右栏', .9, (460, 113, 850, 149)),
        ]
        columns = ColumnCandidate(439, tuple(range(8)), (8,), ())
        result = propose_segments(lines, 906, 1271, columns)
        self.assertEqual([question.label for question in result.questions], ['12', '例题', '13'])
        self.assertEqual(result.questions[0].regions, ((0, 598, 439, 835),))
        self.assertEqual(result.questions[1].regions, ((0, 835, 439, 1271),))
        self.assertTrue(result.unassigned)

    def test_independent_example_requires_structural_marker_and_subquestions(self):
        lines = [
            OcrLine('7.阅读材料', .9, (20, 50, 300, 70)),
            OcrLine('知识点 运算', .9, (20, 180, 250, 200)),
            OcrLine('【例题】请计算', .9, (20, 220, 250, 240)),
            OcrLine('(1) 算式', .9, (30, 260, 180, 280)),
            OcrLine('(2) 算式', .9, (30, 300, 180, 320)),
        ]
        result = propose_single_column(lines, 500, 500)
        self.assertEqual([question.label for question in result.questions], ['7', '例题'])
        self.assertEqual(result.questions[0].regions, ((0, 50, 500, 180),))
        self.assertEqual(result.questions[1].regions, ((0, 180, 500, 500),))

    def test_section_heading_without_example_marker_stays_unassigned(self):
        lines = [
            OcrLine('7.阅读材料', .9, (20, 50, 300, 70)),
            OcrLine('知识点 运算', .9, (20, 180, 250, 200)),
            OcrLine('(1) 算式', .9, (30, 260, 180, 280)),
            OcrLine('(2) 算式', .9, (30, 300, 180, 320)),
        ]
        result = propose_single_column(lines, 500, 500)
        self.assertEqual([question.label for question in result.questions], ['7'])
        self.assertIn((0, 180, 500, 500), result.unassigned)

    def test_multiple_headings_do_not_change_existing_boundary_policy(self):
        lines = [
            OcrLine('7.上一题', .9, (20, 50, 300, 70)),
            OcrLine('基础题', .9, (20, 180, 250, 200)),
            OcrLine('易错点', .9, (20, 240, 250, 260)),
        ]
        result = propose_single_column(lines, 500, 500)
        self.assertEqual(result.questions[0].regions, ((0, 50, 500, 240),))
        self.assertIn((0, 240, 500, 500), result.unassigned)

    def test_regular_subquestions_are_not_promoted_to_separate_example(self):
        lines = [
            OcrLine('7.阅读下面例题并回答', .9, (20, 50, 300, 70)),
            OcrLine('分析例题的步骤', .9, (20, 90, 220, 110)),
            OcrLine('(1) 第一问', .9, (30, 130, 180, 150)),
            OcrLine('(2) 第二问', .9, (30, 170, 180, 190)),
        ]
        result = propose_single_column(lines, 500, 500)
        self.assertEqual([question.label for question in result.questions], ['7(1)', '7(2)'])

    def test_obscured_leading_question_recovered_from_option_run(self):
        lines = [
            OcrLine('名课型', 0.8, (70, 40, 133, 62)),
            OcrLine('基础题《', 0.9, (124, 139, 226, 170)),
            OcrLine('知识点1去括号', 0.9, (67, 174, 219, 212)),
            OcrLine('去括号的依据是', 1.0, (86, 210, 223, 246)),
            OcrLine('A.乘法交换律', 1.0, (87, 244, 209, 279)),
            OcrLine('B.乘法结合律', 1.0, (86, 278, 207, 312)),
            OcrLine('C.乘法对加法的分配律', 1.0, (84, 308, 283, 344)),
            OcrLine('D.乘法交换律与乘法对加法的分配律', 1.0, (85, 342, 397, 375)),
            OcrLine('2.下列去括号中，正确的是', 1.0, (80, 376, 288, 406)),
            OcrLine('3.下一题', 0.9, (20, 500, 160, 520)),
        ]
        columns = ColumnCandidate(500, tuple(range(10)), (), ())
        result = propose_segments(lines, 1000, 600, columns)
        self.assertEqual(result.questions[0].label, '1')
        self.assertEqual(result.questions[0].regions, ((0, 210, 500, 376),))
        self.assertIn((0, 0, 500, 210), result.unassigned)
        self.assertNotIn((0, 0, 500, 376), result.unassigned)

    def test_heading_above_first_anchor_is_not_recovered_as_question(self):
        lines = [
            OcrLine('基础题《', 0.9, (124, 139, 226, 170)),
            OcrLine('知识点1去括号', 0.9, (67, 174, 219, 212)),
            OcrLine('2.下一题', 0.9, (20, 300, 160, 320)),
        ]
        columns = ColumnCandidate(500, (0, 1, 2), (), ())
        result = propose_segments(lines, 1000, 600, columns)
        self.assertEqual([question.label for question in result.questions], ['2'])
        self.assertIn((0, 0, 500, 300), result.unassigned)

    def test_option_run_with_gap_larger_than_one_is_not_recovered(self):
        lines = [
            OcrLine('去括号的依据是', 1.0, (86, 210, 223, 246)),
            OcrLine('A.乘法交换律', 1.0, (87, 244, 209, 279)),
            OcrLine('B.乘法结合律', 1.0, (86, 278, 207, 312)),
            OcrLine('C.乘法对加法的分配律', 1.0, (84, 308, 283, 344)),
            OcrLine('D.选项', 1.0, (85, 342, 200, 375)),
            OcrLine('3.下一题', 0.9, (20, 400, 160, 420)),
        ]
        columns = ColumnCandidate(500, (0, 1, 2, 3, 4, 5), (), ())
        result = propose_segments(lines, 1000, 600, columns)
        self.assertEqual([question.label for question in result.questions], ['3'])
        self.assertIn((0, 0, 500, 400), result.unassigned)

    def test_stem_far_above_option_run_is_not_recovered(self):
        lines = [
            OcrLine('知识点1去括号', 0.9, (67, 174, 219, 212)),
            OcrLine('A.乘法交换律', 1.0, (87, 344, 209, 379)),
            OcrLine('B.乘法结合律', 1.0, (86, 378, 207, 412)),
            OcrLine('C.乘法对加法的分配律', 1.0, (84, 408, 283, 444)),
            OcrLine('D.选项', 1.0, (85, 442, 200, 475)),
            OcrLine('2.下一题', 0.9, (20, 500, 160, 520)),
        ]
        columns = ColumnCandidate(500, (0, 1, 2, 3, 4, 5), (), ())
        result = propose_segments(lines, 1000, 600, columns)
        self.assertEqual([question.label for question in result.questions], ['2'])
        self.assertIn((0, 0, 500, 500), result.unassigned)

    def test_subquestions_share_header_and_orphan_is_preserved(self):
        lines = [
            OcrLine('14.计算', 0.9, (20, 50, 140, 70)),
            OcrLine('(1) 算式', 0.9, (40, 100, 150, 120)),
            OcrLine('(2) 算式', 0.9, (40, 200, 150, 220)),
            OcrLine('15.下一题', 0.9, (20, 300, 180, 320)),
            OcrLine('16.右栏', 0.9, (520, 170, 700, 190)),
        ]
        columns = ColumnCandidate(500, (0, 1, 2, 3), (4,), ())
        result = propose_segments(lines, 1000, 500, columns)
        self.assertEqual([question.label for question in result.questions], ['14(1)', '14(2)', '15', '16'])
        self.assertEqual(result.questions[0].materials, ((0, 50, 500, 100),))
        self.assertEqual(result.questions[1].materials, result.questions[0].materials)
        self.assertIn((500, 0, 1000, 170), result.unassigned)
        self.assertTrue(result.reasons)

    def test_ambiguous_duplicate_subnumbers_keep_parent_together(self):
        lines = [
            OcrLine('1.证明', 0.9, (10, 50, 100, 70)),
            OcrLine('(1) 第一步', 0.9, (30, 100, 130, 120)),
            OcrLine('(1) 第二步', 0.9, (30, 150, 130, 170)),
            OcrLine('2.右栏', 0.9, (510, 20, 650, 40)),
        ]
        result = propose_segments(lines, 1000, 500, ColumnCandidate(500, (0, 1, 2), (3,), ()))
        self.assertEqual(result.questions[0].label, '1')
        self.assertEqual(result.questions[0].regions, ((0, 50, 500, 500),))

    def test_isolated_false_anchor_does_not_hide_aligned_subquestions(self):
        lines = [
            OcrLine('14.计算', 0.9, (40, 50, 160, 70)),
            OcrLine('(1) 算式', 0.9, (100, 100, 200, 120)),
            OcrLine('(2) 手写误识别', 0.5, (30, 130, 110, 150)),
            OcrLine('(2) 算式', 0.9, (105, 200, 210, 220)),
            OcrLine('15.下一题', 0.9, (40, 300, 180, 320)),
            OcrLine('16.右栏', 0.9, (520, 50, 700, 70)),
        ]
        result = propose_segments(lines, 1000, 500, ColumnCandidate(500, (0, 1, 2, 3, 4), (5,), ()))
        self.assertEqual([question.label for question in result.questions[:2]], ['14(1)', '14(2)'])
        self.assertTrue(result.reasons)

    def test_competing_printed_and_handwritten_subquestions_keep_parent(self):
        lines = [
            OcrLine('7.应用题', 0.9, (480, 130, 870, 160)),
            OcrLine('(1) 第一问', 0.9, (507, 256, 875, 285)),
            OcrLine('(2) 第二问', 0.9, (505, 316, 878, 351)),
            OcrLine('(3) 第三问', 0.9, (507, 380, 878, 416)),
            OcrLine('(2) 手写答案', 0.9, (475, 581, 734, 627)),
            OcrLine('(3) 手写答案', 0.9, (479, 673, 782, 736)),
            OcrLine('8.下一题', 0.9, (488, 868, 876, 905)),
        ]
        result = propose_segments(lines, 910, 1409, ColumnCandidate(452, (), tuple(range(7)), ()))
        question = next(item for item in result.questions if item.label == '7')
        self.assertEqual(question.regions, ((452, 130, 910, 868),))

    def test_circled_steps_in_example_do_not_split_parent(self):
        lines = [
            OcrLine('4.某同学的作业', 0.9, (20, 50, 300, 70)),
            OcrLine('① 一步', 0.9, (70, 100, 150, 120)),
            OcrLine('② 一步', 0.9, (70, 150, 150, 170)),
            OcrLine('③ 一步', 0.9, (70, 200, 150, 220)),
            OcrLine('8.下一题', 0.9, (520, 50, 700, 70)),
        ]
        result = propose_segments(lines, 1000, 500, ColumnCandidate(500, (0, 1, 2, 3), (4,), ()))
        self.assertEqual(result.questions[0].label, '4')
        self.assertEqual(result.questions[0].regions, ((0, 50, 500, 500),))

    def test_same_height_subquestions_keep_parent_together(self):
        lines = [
            OcrLine('14.计算', 0.9, (20, 50, 140, 70)),
            OcrLine('(1) 算式', 0.9, (40, 100, 150, 120)),
            OcrLine('(2) 算式', 0.9, (45, 100, 155, 120)),
            OcrLine('15.下一题', 0.9, (20, 300, 180, 320)),
        ]
        result = propose_single_column(lines, 500, 500)
        self.assertEqual([question.label for question in result.questions], ['14', '15'])
        self.assertEqual(result.questions[0].regions, ((0, 50, 500, 300),))

    def test_section_heading_is_preserved_as_unassigned(self):
        lines = [
            OcrLine('8.题目', 0.9, (520, 50, 800, 70)),
            OcrLine('易错点 运算', 0.9, (520, 180, 800, 195)),
            OcrLine('9.题目', 0.9, (520, 200, 800, 220)),
            OcrLine('1.左栏', 0.9, (20, 50, 300, 70)),
        ]
        result = propose_segments(lines, 1000, 500, ColumnCandidate(500, (3,), (0, 1, 2), ()))
        question = next(item for item in result.questions if item.label == '8')
        self.assertEqual(question.regions, ((500, 50, 1000, 180),))
        self.assertIn((500, 180, 1000, 200), result.unassigned)

    def test_single_column_candidates_keep_page_header_for_review(self):
        lines = [
            OcrLine('标题', 0.9, (20, 10, 300, 30)),
            OcrLine('1.题目', 0.9, (20, 50, 300, 70)),
            OcrLine('2.题目', 0.9, (20, 200, 300, 220)),
        ]
        result = propose_single_column(lines, 1000, 500)
        self.assertEqual([item.label for item in result.questions], ['1', '2'])
        self.assertIn((0, 0, 1000, 50), result.unassigned)
        self.assertIn('未确认页面是否为单栏', result.reasons)

    def test_same_height_major_anchors_keep_full_page_unassigned(self):
        lines = [OcrLine('1.题目', 0.9, (20, 50, 300, 70)), OcrLine('2.题目', 0.9, (520, 50, 800, 70))]
        result = propose_single_column(lines, 1000, 500)
        self.assertEqual(result.questions, ())
        self.assertEqual(result.unassigned, ((0, 0, 1000, 500),))


if __name__ == '__main__':
    unittest.main()
