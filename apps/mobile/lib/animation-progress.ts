/**
 * 动画制作中的等待文案（S18 拍板 #17）：服务端只给阶段码和个数，说给孩子的那句话在这里拼。
 *
 * 只说系统正在做什么，不说它打算怎么解——孩子不该在动画出来前看到答案，
 * 也不该看到一份随后可能被推翻的计划。
 */
import type {
  TutorAnimationFailReason,
  TutorAnimationPhase,
  TutorAnimationProgress,
} from "@learna/contracts";

const PHASE_LEAD: Record<TutorAnimationPhase, string> = {
  READING: "正在看这道题",
  PLANNING: "正在想办法",
  ACTING: "正在动手做",
  RETRYING: "这样拼不成，换一种做法重来",
};

/** 没有进度时的那句话。 */
const NO_PROGRESS_TEXT = "正在制作动画，你可以先看上面的解法。";

/** 制作中统一接在进度后面的半句：解法已经在上面了，不必干等。 */
const READ_ON = "，你可以先看上面的解法。";

export function describeAnimationProgress(progress?: TutorAnimationProgress): string {
  if (!progress) {
    return NO_PROGRESS_TEXT;
  }
  let lead = PHASE_LEAD[progress.phase];
  // 只有这两个数是服务端校验过的（打算剪几刀、算核收下了几步），别的细节不往外说
  if (progress.phase === "PLANNING" && progress.plannedCuts) {
    lead = `正在想办法：打算剪 ${progress.plannedCuts} 刀`;
  }
  if (progress.phase === "ACTING" && progress.step) {
    lead = `正在动手做：第 ${progress.step} 步`;
  }
  return `${lead}${READ_ON}`;
}

const FAILURE_TEXT: Record<TutorAnimationFailReason, string> = {
  NOT_SUPPORTED: "这道题现在还做不了动画，可以继续看上面的解法。",
  PROBLEM_UNCLEAR: "没弄清楚你想看哪道题的动画，可以把题目再说一遍。",
  ATTEMPTS_EXHAUSTED: "动画这次没做出来，可以继续看上面的解法。",
  UNAVAILABLE: "制作动画的服务暂时没响应，可以稍后再试，也可以先看上面的解法。",
};

/** 历史消息没有原因分类；文案不下结论说题目行不行，只说这次没出动画。 */
const FAILURE_TEXT_FALLBACK = "这次没能生成动画，可以继续看上面的解法。";

export function describeAnimationFailure(reason?: TutorAnimationFailReason): string {
  return reason ? FAILURE_TEXT[reason] : FAILURE_TEXT_FALLBACK;
}
