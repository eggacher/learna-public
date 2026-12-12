/**
 * 动画制作中与没做成时对孩子说的话（S34）。
 *
 * 只说系统正在做什么，不说它打算怎么解——孩子不该在动画出来前看到答案，
 * 也不该看到一份随后可能被推翻的计划。步骤里的数字只有「几个结果」「几幕」这类计数。
 */
import type {
  TutorAnimationFailReason,
  TutorAnimationProgress,
  TutorAnimationStepKey,
  TutorAnimationStepStatus,
} from "@learna/contracts";

/** 没有步骤表时的那句话（老消息只带阶段码，或是刚触发还没走出第一步）。 */
const NO_PROGRESS_TEXT = "正在制作动画，你可以先看上面的解法。";

/** 制作中统一接在进度后面的半句：解法已经在上面了，不必干等。 */
const READ_ON = "，你可以先看上面的解法。";

const STEP_RUNNING: Record<TutorAnimationStepKey, string> = {
  SOLVE: "正在看题并解一遍",
  WRITE: "正在写动画页面",
  RENDER: "正在跑一遍页面",
  CHECK: "正在核对页面上的结论",
};

/** 做完时的说法：带个数的步骤（解出几个结果、跑通几幕）把个数说出来。 */
const STEP_DONE: Record<TutorAnimationStepKey, (count?: number) => string> = {
  SOLVE: (count) => (count === undefined ? "题目解出来了" : `已解出 ${count} 个结果`),
  WRITE: () => "动画页面写好了",
  RENDER: (count) => (count === undefined ? "页面跑通了" : `页面跑通了 ${count} 幕`),
  CHECK: () => "结论核对通过",
};

const STEP_FAILED: Record<TutorAnimationStepKey, string> = {
  SOLVE: "这道题没解出来",
  WRITE: "页面没写出来",
  RENDER: "页面没跑通",
  CHECK: "页面结论没通过核对",
};

export interface AnimationStepLine {
  key: TutorAnimationStepKey;
  status: TutorAnimationStepStatus;
  text: string;
}

/** 把服务端给的步骤表翻成孩子看得懂的几行；没有步骤表时返回空数组，由调用方回退到通用文案。 */
export function animationStepLines(progress?: TutorAnimationProgress): AnimationStepLine[] {
  if (!progress || progress.steps.length === 0) {
    return [];
  }
  return progress.steps.map((step) => {
    const text =
      step.status === "RUNNING"
        ? STEP_RUNNING[step.key]
        : step.status === "DONE"
          ? STEP_DONE[step.key](step.count)
          : STEP_FAILED[step.key];
    return { key: step.key, status: step.status, text };
  });
}

/** 一行文字版的进度（无障碍朗读、日志与兜底用）。 */
export function describeAnimationProgress(progress?: TutorAnimationProgress): string {
  const lines = animationStepLines(progress);
  if (lines.length === 0) {
    return NO_PROGRESS_TEXT;
  }
  return `${lines.map((line) => line.text).join("；")}${READ_ON}`;
}

const FAILURE_TEXT: Record<TutorAnimationFailReason, string> = {
  NOT_SUPPORTED: "这道题现在还做不了动画，可以继续看上面的解法。",
  PROBLEM_UNCLEAR: "没弄清楚你想看哪道题的动画，可以把题目再说一遍。",
  // 「算不出」包括条件不够、不是数学题、没有可复算的数值答案：固定文案不下结论说缺条件，具体原因由括号里模型给的那句说。
  UNSOLVABLE: "这道题算不出结果，所以没做动画。",
  SOLVE_MISMATCH: "我没能把这道题算对，先看上面的解法吧。",
  ATTEMPTS_EXHAUSTED: "动画这次没做出来，可以继续看上面的解法。",
  UNAVAILABLE: "制作动画的服务暂时没响应，可以稍后再试，也可以先看上面的解法。",
};

/** 历史消息没有原因分类；文案不下结论说题目行不行，只说这次没出动画。 */
const FAILURE_TEXT_FALLBACK = "这次没能生成动画，可以继续看上面的解法。";

/**
 * 失败文案（S34）：分类文案是固定的，只有「这道题算不出结果」会把模型给的原因接在后面——
 * 那句原因本来就是讲给孩子听的；其余失败的原因留着报错细节，不往界面上端。
 */
export function describeAnimationFailure(reason?: TutorAnimationFailReason, detail?: string): string {
  const base = reason ? FAILURE_TEXT[reason] : FAILURE_TEXT_FALLBACK;
  const note = reason === "UNSOLVABLE" ? detail?.trim() : undefined;
  return note ? `${base}（${note}）` : base;
}
