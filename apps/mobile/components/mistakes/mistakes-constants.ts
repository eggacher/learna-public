/** 错题本学科标签与筛选项：筛选值直接交给服务端。 */
import type { MistakeSubject } from "@learna/contracts";

export const SUBJECT_LABEL: Record<MistakeSubject, string> = {
  MATH: "数学",
  CHINESE: "语文",
  ENGLISH: "英语",
  UNKNOWN: "待分类",
};

export const FILTERS: { key: string; label: string; subject: MistakeSubject | null }[] = [
  { key: "all", label: "全部", subject: null },
  { key: "math", label: "数学", subject: "MATH" },
  { key: "english", label: "英语", subject: "ENGLISH" },
];
