/** 任务学科的显示名与别名归一：数据来自共享契约，App 侧只放查表逻辑。 */
import { TASK_SUBJECTS, type TaskSubject } from "@learna/contracts";

/** 枚举 → 中文名。未知值如实显示为「其他」，不再静默当成英语。 */
export function taskSubjectLabel(subject: TaskSubject): string {
  return TASK_SUBJECTS.find((item) => item.value === subject)?.label ?? "其他";
}

/** 中文名或作业本简称 → 枚举；对不上归「其他」。 */
export function resolveTaskSubject(raw: string): TaskSubject {
  const text = raw.trim();
  return (
    TASK_SUBJECTS.find(
      (item) => item.label === text || (item.aliases as readonly string[]).includes(text),
    )?.value ?? "OTHER"
  );
}
