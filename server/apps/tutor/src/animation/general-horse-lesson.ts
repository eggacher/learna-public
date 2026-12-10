/** 将军饮马知识点示例：同侧图与文字共用口径；有具体条件的题不冒充示例。 */
import { compactWords } from './animation-request'

export const GENERAL_HORSE_EXAMPLE = '示例：将军饮马，军营 A 和营地 B 位于河的同一侧，先到河边再到 B，怎样走最短？'

export const GENERAL_HORSE_SOLUTION = [
  '## 示例：将军饮马的同侧最短路径',
  '',
  '题目：军营 A 和营地 B 在河的同一侧，将军从 A 出发，先到河边饮马，再到 B。河边哪个点 P 能让路程最短？',
  '',
  '### 第一步：画出同侧两点',
  '画一条直线表示河，把 A、B 都画在河的同一侧。在河上任取一点 P，连接 AP 和 PB。',
  '',
  '### 第二步：作对称点',
  '作 A 关于河的对称点 $A^{\\prime}$。因为 P 在对称轴上，所以 $PA=PA^{\\prime}$，于是 $PA+PB=PA^{\\prime}+PB$。',
  '',
  '### 第三步：连接成直线',
  '$A^{\\prime}$ 和 B 在河的两侧。连接 $A^{\\prime}B$，它与河的交点就是最佳饮马点 P。',
  '',
  '### 第四步：说明为什么最短',
  '对河上任意点 Q，$QA+QB=QA^{\\prime}+QB\\geq A^{\\prime}B$。当 Q 是线段 $A^{\\prime}B$ 与河的交点时取等号，所以最短路程是 $A^{\\prime}B$。',
].join('\n')

/** 知识点词：说「将军饮马」或「饮马」，都是在问这一类最短路径题。 */
const KNOWLEDGE_POINT = /将军饮马|饮马/

/**
 * 具体题设的信号：数字、字母点号、位置条件、图形与变式题。
 * 出现任何一项就不套用固定示例——示例的解法不是这道题的答案，宁可交还文字解法，也不替孩子改题。
 */
const PROBLEM_SPECIFICS = /\d|[A-Za-z]|如图|距|米|两侧|两边|对岸|对面|异侧|异边|岸|两点|造桥|桥|正方形|矩形|长方形|三角形|坐标|多少|的值|等于/

/** 只看最近一句有内容的孩子消息：只问知识点就选示例，不回退到更早的题。 */
export function selectGeneralHorseLesson(childTexts: string[]): { problem: string; solution: string } | null {
  const last = childTexts.map(text => text.trim()).filter(Boolean).at(-1)
  if (!last) return null
  const words = compactWords(last)
  if (!KNOWLEDGE_POINT.test(words) || PROBLEM_SPECIFICS.test(words)) return null
  return { problem: GENERAL_HORSE_EXAMPLE, solution: GENERAL_HORSE_SOLUTION }
}
