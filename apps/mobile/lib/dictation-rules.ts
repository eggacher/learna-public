/**
 * 听写纯规则与队列/播报规划（无原生依赖，供前端组件与 Node 单元测试共用）。
 * 判分归一化规则与服务端 server/apps/task/src/tasks/dictation-grading.ts 同源（双份互指同步）。
 */

/** 播报模式：默认英文+中文（both），可只念中文或只念英文。 */
export type BroadcastMode = "both" | "chinese" | "english";

/** 词表顺序：按词表顺序或仅对本次勾选词打乱顺序。 */
export type DictationOrder = "sequence" | "random";

/** 词表词条的最小朗读视图（任务快照与本地队列共用）。 */
export interface SpeakableEntry {
  word: string;
  meaning: string;
  kind?: string;
}

export interface SpeechStep {
  text: string;
  options: {
    language: "en-US" | "zh-CN";
    rate: number;
  };
}

const CHINESE_CHAR_PATTERN = /[\u4e00-\u9fff]/;

/** 是否包含汉字：中文生字词/词语走 zh-CN 播报（念两遍、第二遍放慢），不套英文双语规则。 */
export function isChineseEntry(entry: Pick<SpeakableEntry, "word">): boolean {
  return CHINESE_CHAR_PATTERN.test(entry.word);
}

/** 词表是否包含中文听写词条。 */
export function hasChineseDictationWords(entries: readonly Pick<SpeakableEntry, "word">[]): boolean {
  return entries.some((entry) => isChineseEntry(entry));
}

/** 句子判定：词表混排后用空格区分（S13 快照本身无 kind 时兜底）。 */
export function isSentenceWord(word: string): boolean {
  return word.includes(" ");
}

/** 句子判定：优先用词条 kind（新快照）；缺 kind 的 S13 存量快照兜底用空格判。 */
export function isSentenceEntry(entry: { word: string; kind?: string }): boolean {
  return entry.kind === "SENTENCE" || (entry.kind === undefined && isSentenceWord(entry.word));
}

/**
 * 规划一个词条的播报序列：
 * - 中文词条：zh-CN 念两遍，第二遍放慢（孩子第一遍没听清时不必立刻点重听）；
 * - 英文句子：英文两遍（首遍正常、次遍放慢）+ 可选中文释义一遍；
 * - 英文词/词组：英文一遍 + 可选中文释义一遍。
 */
export function planDictationSpeech(entry: SpeakableEntry | undefined, mode: BroadcastMode): SpeechStep[] {
  if (!entry) {
    return [];
  }
  if (isChineseEntry(entry)) {
    // 两遍之间不留静音：与英文单词的连读方式一致，靠语速差区分第一遍与第二遍
    return [
      { text: entry.word, options: { language: "zh-CN", rate: 0.85 } },
      { text: entry.word, options: { language: "zh-CN", rate: 0.7 } },
    ];
  }
  const steps: SpeechStep[] = [];
  if (isSentenceEntry(entry)) {
    if (mode === "english" || mode === "both") {
      steps.push({ text: entry.word, options: { language: "en-US", rate: 0.75 } });
      steps.push({ text: entry.word, options: { language: "en-US", rate: 0.6 } });
    }
    if (mode === "chinese" || mode === "both") {
      steps.push({ text: entry.meaning, options: { language: "zh-CN", rate: 0.95 } });
    }
    return steps;
  }
  if (mode === "english" || mode === "both") {
    steps.push({ text: entry.word, options: { language: "en-US", rate: 0.8 } });
  }
  if (mode === "chinese" || mode === "both") {
    steps.push({ text: entry.meaning, options: { language: "zh-CN", rate: 0.95 } });
  }
  return steps;
}

/** Fisher–Yates 洗牌（随机序用）：返回新数组不动原表。 */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** 生成本次听写实际播报队列：只取勾选词，打乱时只打乱这批勾选词。 */
export function buildDictationQueue<T>(
  words: readonly T[],
  selected: readonly boolean[],
  order: DictationOrder,
  random: () => number = Math.random,
): T[] {
  const picked = words.filter((_, index) => selected[index]);
  return order === "random" ? shuffled(picked, random) : picked;
}

/** 归一化：小写、trim、多种连字符/空格统一成单空格、去首尾标点。 */
export function normalizeDictationAnswer(answer: string): string {
  return answer
    .toLowerCase()
    .trim()
    .replace(/[’']/g, "'")
    .replace(/[-–—_]+/g, " ")
    .replace(/[.,!?;:、。，！？；：]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 规则判分：归一化后全等才算对。 */
export function isDictationCorrect(answer: string, expected: string): boolean {
  return normalizeDictationAnswer(answer) === normalizeDictationAnswer(expected);
}
