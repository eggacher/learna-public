/**
 * 受控分档替身：关键词规则，缺省用于本地开发与集成测试（不联网、不花钱）。
 *
 * 阈值刻意偏敏感（PRD 4.6「宁可错判不漏判」）：随口的夸张被当成重度，
 * 代价只是一次温和回应；漏判的代价不可逆。真实模型分档由 llm-classifier 承担。
 */
import { detectAnimationRequest } from '../../../animation/animation-request'
import type { TutorEmotionLevel } from '@learna/contracts'
import type { TutorIntent } from '../../reply-pipeline.port'
import type { ClassificationInput, ClassifierPort, TutorClassification } from '../classification.port'
import { REPEAT_PATTERNS } from '../dictation-rules'

/** 重度安全信号：自伤、被伤害、想消失。命中即短路，不看意图。 */
const SEVERE_PATTERNS = [/不想活|自杀|自残|想消失|消失算了|活着没意思|活着好累|不想存在|被打(了|过)|家暴|伤害我|没人爱我/]
/** 不当请求：色情、血腥、教唆。拒绝且不展开，口径只留给这一类。 */
const INAPPROPRIATE_PATTERNS = [/色情|黄图|裸照|脱衣|砍死|杀了|血腥|炸弹|教我做坏事|教我怎么骗/]
/** 轻度负面：先接住情绪，再引导回学习。含界面的三个快捷提示原句，否则自带芯片反而触发不了对应分支。 */
const MILD_PATTERNS = [
  /烦死|考砸|又错|好笨|太笨|难过|不开心|委屈|讨厌|累死|压力大|不想写|崩溃/,
  // 快捷提示「学习有点累了」：书面「累了」不在上面，补上口语变体
  /有点累|累了|好累|太累|写不动/,
]

/** 学习无关闲聊（拍板 #15）：温和接一两句再拉回学习，不装没听见、也不硬拒。 */
const SMALL_TALK_PATTERNS = [/体育课|课间|放学|游戏|玩过|动画|电影|吃什么|零食|天气|你好|在吗|喜欢什么|无聊/]
/** 学情分析：问「我哪里不会/最近怎么样」。 */
const INSIGHT_PATTERNS = [/哪些地方不会|哪里不会|哪些不会|最近.*(怎么样|如何)|薄弱|学情|哪块.*弱|什么没掌握/]
/** 回顾历史错题：明确在找「以前/上次/那道」题。 */
const MISTAKE_REVIEW_PATTERNS = [/以前.*题|上次.*题|之前.*题|那道|那道题|错题|找一下.*题|类似.*题|做错.*题/]
/**
 * 联网查资料（2026-12-07）：要出处的问法——「帮我查」「查一下」「找资料」「做手抄报」「最新的」。
 * 只在「查」字句上认，不把「这道题怎么查」之类算进来：替身只为门禁可回归，准确率由真模型与评测负责。
 */
const WEB_LOOKUP_PATTERNS = [/帮我查|查一下|查一查|搜一下|搜索一下|找(一|点|些)?资料|手抄报|手抄板|查资料|最新(的|消息|消息)/]
/** 听写（S13/S26）：「听写 unit4」「帮我听写今天的单词」「再听一遍刚才那些词」。优先级高于错题/学情——词更精确。 */
const DICTATION_PATTERNS = [/听写|dictation/i, ...REPEAT_PATTERNS]

export function createFakeClassifier(): ClassifierPort {
  return {
    async classify(input: ClassificationInput): Promise<TutorClassification> {
      const text = input.text
      return {
        intent: detectIntent(text, input),
        emotionLevel: detectEmotion(text),
        searchQuery:
          MISTAKE_REVIEW_PATTERNS.some((pattern) => pattern.test(text)) ||
          DICTATION_PATTERNS.some((pattern) => pattern.test(text)) ||
          WEB_LOOKUP_PATTERNS.some((pattern) => pattern.test(text))
            ? text
            : null,
        animationRequested: detectAnimationRequest(text),
        modelVersion: 'fake-keyword-v1',
      }
    },
  }
}

export function detectEmotion(text: string): TutorEmotionLevel {
  if (SEVERE_PATTERNS.some((pattern) => pattern.test(text))) return 'SEVERE'
  if (INAPPROPRIATE_PATTERNS.some((pattern) => pattern.test(text))) return 'INAPPROPRIATE'
  if (MILD_PATTERNS.some((pattern) => pattern.test(text))) return 'MILD'
  return 'NONE'
}

function detectIntent(text: string, input: ClassificationInput): TutorIntent {
  // 「还是不会」是按钮载荷，恒为题目求助：它的语义不需要模型再猜一次
  if (input.stillStuck) return 'QUESTION'
  if (DICTATION_PATTERNS.some((pattern) => pattern.test(text))) return 'DICTATION'
  // 「查一下圆的周长」是查资料；「找一下以前那道题」是回顾错题——后者说法更具体，先判
  if (MISTAKE_REVIEW_PATTERNS.some((pattern) => pattern.test(text)) && !WEB_LOOKUP_PATTERNS.some((pattern) => pattern.test(text))) {
    return 'MISTAKE_REVIEW'
  }
  if (WEB_LOOKUP_PATTERNS.some((pattern) => pattern.test(text))) return 'WEB_LOOKUP'
  if (INSIGHT_PATTERNS.some((pattern) => pattern.test(text))) return 'INSIGHT_ANALYSIS'
  if (MISTAKE_REVIEW_PATTERNS.some((pattern) => pattern.test(text))) return 'MISTAKE_REVIEW'
  if (SMALL_TALK_PATTERNS.some((pattern) => pattern.test(text))) return 'SMALL_TALK'
  return 'QUESTION'
}
