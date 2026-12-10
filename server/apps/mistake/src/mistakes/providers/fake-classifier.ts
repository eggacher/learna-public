/**
 * 受控分类替身：只在骨架树里按关键词命中，认不出就返回 null。
 * 用途是让 A 小步的收录链路可测，不冒充真实分类效果；
 * 真实样例的分类准确率由 B 小步用模型适配器单独验证。
 */
import type { Classification, ClassificationInput, ClassificationPort } from '../classification.port'
import { KNOWLEDGE_POINT_SKELETON } from '../knowledge-point-skeleton'

/** 关键词 → 骨架节点 label；命中越具体越靠前。 */
const KEYWORDS: { test: RegExp; label: string; subject: string }[] = [
  { test: /异分母/, label: '异分母分数加减法', subject: 'MATH' },
  { test: /同分母/, label: '同分母分数加减法', subject: 'MATH' },
  // 形如 3/4 + 1/4 的分数加减：同分母直接相加是小学高频题型
  { test: /\d+\s*\/\s*\d+\s*[+\-]\s*\d+\s*\/\s*\d+/, label: '同分母分数加减法', subject: 'MATH' },
  { test: /\d+\s*[×*]\s*\d+|乘法/, label: '多位数的乘法', subject: 'MATH' },
  { test: /除法|÷/, label: '除数是两位数的除法', subject: 'MATH' },
  { test: /百分数|%/, label: '百分数与分数互化', subject: 'MATH' },
  { test: /小数/, label: '小数加减法', subject: 'MATH' },
  { test: /相遇|追及|速度/, label: '相遇与追及', subject: 'MATH' },
  { test: /面积/, label: '三角形面积', subject: 'MATH' },
  { test: /周长/, label: '长方形与正方形的周长', subject: 'MATH' },
  { test: /有理数/, label: '有理数加减法', subject: 'MATH' },
  { test: /方程/, label: '解一元一次方程', subject: 'MATH' },
  // 语文：只命中两类最典型的题干用词，够测链路，不冒充识别准确率
  { test: /文言|论语|诫子书|世说新语/, label: '文言文阅读', subject: 'CHINESE' },
  { test: /修辞|比喻|拟人|排比/, label: '修辞手法', subject: 'CHINESE' },
  { test: /现在完成时|have\s+\w+ed/i, label: '现在完成时', subject: 'ENGLISH' },
  { test: /过去时|yesterday|ago/i, label: '一般过去时', subject: 'ENGLISH' },
  { test: /进行时|now|ing\b/i, label: '现在进行时', subject: 'ENGLISH' },
  { test: /定语从句|which|who\s+is/i, label: '定语从句', subject: 'ENGLISH' },
  { test: /复数|plural/i, label: '名词单复数', subject: 'ENGLISH' },
  { test: /比较级|more\s+\w+|er\s+than/i, label: '形容词与副词比较级', subject: 'ENGLISH' },
  { test: /介词|in\s+the|on\s+the/i, label: '介词用法', subject: 'ENGLISH' },
]

export function createFakeClassifier(): ClassificationPort {
  return {
    // 与 worker 落库的 classificationModel（'fake'）同源，身份扫描靠它判「同身份不重置」
    identity: 'fake',
    async classify(input: ClassificationInput): Promise<Classification | null> {
      const question = input.question ?? ''
      for (const keyword of KEYWORDS) {
        if (!keyword.test.test(question)) continue
        if (input.subject && input.subject !== keyword.subject) continue
        const node = KNOWLEDGE_POINT_SKELETON.find((item) => item.label === keyword.label)
        if (!node) continue
        return {
          subject: node.subject,
          category: node.category,
          topic: node.topic,
          label: node.label,
          classifierVersion: 'fake-keyword-v1',
        }
      }
      // 提示命中骨架节点时优先采纳（S4 的 knowledgePointName 仅作候选）。
      const hint = input.candidateHint?.trim()
      if (hint) {
        const node = KNOWLEDGE_POINT_SKELETON.find(
          (item) => item.label === hint && (!input.subject || item.subject === input.subject),
        )
        if (node) {
          return {
            subject: node.subject,
            category: node.category,
            topic: node.topic,
            label: node.label,
            classifierVersion: 'fake-hint-v1',
          }
        }
      }
      return null
    },
  }
}
