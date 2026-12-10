/** 档案工具：后端年级枚举 ↔ 中文标签、档案 → StudyProvider 投影（「我的」与「设置」共用）。 */
import type { ChildProfile, GradeLevel } from "@learna/contracts";

/** 后端 GRADE_x 枚举 ↔ 中文年级标签（PRD 7.2：三～初三）。 */
export const GRADE_OPTIONS: [GradeLevel, string][] = [
  ["GRADE_3", "三年级"],
  ["GRADE_4", "四年级"],
  ["GRADE_5", "五年级"],
  ["GRADE_6", "六年级"],
  ["GRADE_7", "初一"],
  ["GRADE_8", "初二"],
  ["GRADE_9", "初三"],
];

export const gradeLabel = (gradeLevel: string): string =>
  GRADE_OPTIONS.find(([value]) => value === gradeLevel)?.[1] ?? "未设置年级";

/** 演示数据源需要中文年级与本地 limit 字段，从后端档案投影过去。 */
export function toStudyProfile(profile: ChildProfile) {
  return {
    id: profile.childId,
    name: profile.nickname,
    grade: gradeLabel(profile.gradeLevel),
    limit: profile.reviewLimit,
  };
}
