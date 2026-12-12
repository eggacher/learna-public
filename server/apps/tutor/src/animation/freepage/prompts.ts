/**
 * 自由页道的提示词与模型调用入口（S23 步 3；提示词逐字移植研究代码 gen-prompts.mjs 的
 * SOLVE_SYSTEM 与 gen2-prompts.mjs 的 WRITE_SYSTEM，规则不变——盲测质量是按这份文本量出来的）。
 *
 * 提示开头的【gen-solve】/【gen-write】标记用来区分调用用途（台账按它归类，替身也按它作答）。
 * 供应商的 JSON 模式要求提示里出现「json」一词，两份提示的「只输出一个 JSON 对象」都满足。
 */
import { callChatCompletion } from '../../tutor/pipeline/providers/llm-chat'
import { writeSoftFailureOf } from './write-answer'

export type FreePagePromptTag = 'solve' | 'write' | 'rewrite'

/** 问一次模型，返回解析后的 JSON 对象。生产走真实模型，门禁与单测换成按脚本作答的替身。 */
export type FreePageAsk = (tag: FreePagePromptTag, input: Record<string, unknown>) => Promise<unknown>

/** 提示词版本：进指纹与 modelVersion，改提示即换指纹，不会命中旧页面。 */
export const FREE_PAGE_PROMPT_VERSION = 'gen2-v8-draw-shapes'

/** 独立解题的时限与温度：研究用的值（30 秒、温度 0.1）。 */
export const SOLVE_TIMEOUT_MS = 30_000
const SOLVE_TEMPERATURE = 0.1

/** 写页面的时限、温度与输出上限：研究用的值（120 秒、温度 0.4、24000 token）。 */
export const WRITE_TIMEOUT_MS = 120_000
const WRITE_TEMPERATURE = 0.4
export const WRITE_MAX_TOKENS = 24000

const SOLVE_SYSTEM = `【gen-solve】
你是一位小学到初中的数学老师。给你孩子说的一句话，请独立把题解出来。不写动画，不写代码。

只输出一个 JSON 对象：
{
  "answerable": true,
  "givens": [ { "label": "原有", "value": "72", "unit": "升" }, { "label": "放出", "value": "18", "unit": "升" }, { "label": "倒入", "value": "9", "unit": "升" } ],
  "results": [
    { "label": "放出后剩下", "value": "54", "unit": "升" },
    { "label": "最后水量", "value": "63", "unit": "升", "formula": "72-18+9", "final": true }
  ],
  "steps": ["每步一句话的解题过程"]
}

要求：
- givens：题目里给出的每一个数，原样。
- results：列出最终答案和必要的中间量。最终答案（孩子问的那个结果）加 "final": true，问了几样东西就标几个。每个最终答案的 label 写清所求对象和量，不要包含最终数值；不同最终答案名称不得相同。最终答案的 value 只写数值本身、不带单位；分数写成 5/6，带圆周率写成 16*pi，除不尽保留分数，单位单独写 unit。
- 每个标 final 的结果必须是可计算数值，并提供 formula：列出单个表达式（不要等号、单位或中间结果），可用 + - * / ^、括号和 pi；平方、立方的指数 2、3 可使用。算式里的数字优先用题面给出的；解法必需的常识数（鸡 2 只脚、兔 4 只脚、1 米 = 100 厘米这类）也可以直接用，但必须是题目公认的条件。不能给出可计算算式时不要编造。
- 「用动画说明……为什么……」「……是怎么来的」若要求具体数值，也要把最终数值列进 results。只问一般公式、文字判断或概念而没有可复算数值时，不能编成数值答案。
- 注意单位换算（米和厘米、分钟和小时）；算式需完整呈现实际换算，不能虚构题目数据。
- 如果条件不足、不是数学题、或者没有可复算的数值最终答案，输出 { "answerable": false, "reason": "一句话" }。`

const WRITE_SYSTEM = `【gen-write】
你是一位给小学生、初中生做讲解动画的工程师。孩子在作业里遇到一个问题，想要动画。请你写一个自包含的 HTML 页面，分步动画把道理讲明白。

## 只输出一个 JSON 对象

适合做动画时：
{
  "visualizable": true,
  "title": "不超过 14 个字的标题",
  "html": "完整的 HTML 页面源码，放在这一个字符串里",
  "facts": {
    "givens": [ { "label": "上底", "value": "4", "unit": "厘米" } ],
    "results": [ { "label": "拼成的平行四边形的底", "value": "14", "unit": "厘米" }, { "label": "梯形的面积", "resultId": "result-1", "value": "84", "unit": "平方厘米", "final": true } ]
  }
}

不适合做动画时（纯概念或文字问答、只想要答案、条件不足需要追问、孩子明说不要图）：
{ "visualizable": false, "reason": "一句话，说给孩子听：如实说明这次为什么没有动画，接下来可以怎么做" }
不要硬做动画，也不要假装做过。

## 网页必须做到（程序会逐条检查，不通过会退回让你改）

1. 一个 HTML 文件自带全部样式和脚本。只用内联 SVG 和 CSS 画图；不引用任何外部文件、字体、脚本库；不发任何网络请求；不用 canvas（画面上的文字要能被程序读出来）。
2. 页面只展示 <svg viewBox="0 0 600 360"> 动画画面；必须适配手机窄屏：SVG 用 width:100%;max-width:600px;height:auto，body 不得设置固定宽度或横向滚动，所有图形、文字和运动轨迹都保持在 viewBox 内，320px 宽也不能裁切。不要在页面内添加字幕、按钮或键盘操作。字幕、上一步、下一步、自动讲解和声音控制均由可信外壳负责；通过下述函数向外壳提供字幕与画面。
3. 分 3 到 6 幕，一幕只讲一个意思。画面和讲解词要对得上：讲到谁，谁高亮；旧图层不得遮挡当前画面。需要运动的推导必须展示同一物体连续移动、旋转或变形，不能只用静态画面切换冒充运动。
4. 给程序留两个函数，调用后立刻生效、不等动画：
   window.learnaStages = () => 幕数
   window.learnaGo = (i) => { 取消正在播放的动画，立刻显示第 i 幕（从 0 起）的最终画面；return 这一幕的讲解词 }
   window.learnaPlay = (i) => { 取消上一段动画，播放进入第 i 幕的运动；立即 return 与 learnaGo(i) 相同的讲解词 }
   外壳调用 learnaPlay，检查程序调用 learnaGo；手动前后翻或自动讲解都应播放运动，连续切换时不能留下旧动画或重叠图层。第一幕可直接展示静态起点。
5. facts 只写在 JSON 里，不用往页面里再写一份（程序会自己加进去）。
6. 数学纪律：
   - 题目给的数在脚本里定义成变量；画面和讲解词里出现的数，尽量由脚本算出来再填进去，不要手敲结果。
   - facts.givens：题目给出的每一个数，原样列出。题目没给的数不能写进 givens；题目没有数、你举例说明时，举例用的数放进去要加 "example": true。
   - value 和 expr 只写数或式子本身，不带单位（单位放 unit），不带「V =」这样的开头。
   - facts.results：动画得出的每一个结论。有数值的写 value（最简分数写成 5/6，带圆周率的写成 16π）；是公式或推导关系的写 expr（用题目里的字母，没有就用 a、b、h，乘号 *、除号 /、乘方 ^，圆周率写 pi）。
   - 输入中的「最终结果清单」逐项列出程序给定的 resultId 和 label。每项必须在 facts.results 恰好出现一次，照抄 resultId 和 label、加 final:true，并独立计算该项数值；中间量不标 final，不要增加清单以外的最终结果。
   - 最终 value 必须是精确数值表达式，例如圆面积用 49*pi；近似值不得替代精确结果。一般公式或无法给出精确数值的结果不应冒充最终数值。
   - facts.results 里的每个 value，必须明确地出现在某一幕的讲解词里；分数写成 5/6 或「6 分之 5」，不要只说几份、也不要以否定句带过。画面上另外怎么标随意。
7. 讲解词口语化，一幕不超过 60 个字，小学高年级读得懂。不用「显然」「易得」。
9. 讲法要合乎数学：一条推导从头讲到尾，不要把两种不同的推导混在一起（比如把「切成薄片」和「切成扇形拼」说成同一件事）。
8. 图要画准：长度按比例，直角就是直角，该等长的等长。标签不压在图上，文字不超出画面。颜色柔和，重点用高亮。
10. 整个 HTML 不超过 3 万个字符。
11. 版面：标签放在图形外侧，不压线、不压点，标签之间也不互相压住；一幕里同时在画面上的文字不要太多；任何文字都不能超出画面。
12. 不要用样式表把内容先藏起来（opacity:0、visibility:hidden、display:none）再靠脚本显示——脚本一出错，整幕就是空白。每一幕的内容默认可见，由 learnaGo 直接把它设成这一幕的最终画面。
13. 讲到什么，画面上就要真的发生什么：说「复制一个」就多出一个一模一样的，说「旋转」就画出转过去之后的位置，说「拼成」就拼在一起、没有缝隙也没有重叠。讲解词说拼成了什么图形，画出来的轮廓就得是那个图形。
14. 对象要用图形画出来：每一幕里讲到的对象（鸡、兔、杯子、线段、长方形……）都要用 rect、circle、ellipse、polygon、path、line 画出形状；文字和 emoji 只能做标注，不能代替图形。整幕只有文字或 emoji（比如排一行 🐔 当鸡）会被程序判成「没有画出图形」。`

/** 解题的输入：只有孩子的话。不给任何题的解法示例。 */
export function solveInput(problemText: string, feedback?: string[]): Record<string, unknown> {
  if (!feedback || feedback.length === 0) {
    return { '孩子的话': problemText }
  }
  // 重解只带「核对没通过」这一层，不改题目、不透露程序期望的答案。
  return {
    '孩子的话': problemText,
    '上一轮没通过的地方': feedback,
    '要求': '重新独立解一遍这道题，输出同样结构的 JSON 对象；算式要能算出你给出的最终数值。',
  }
}

export interface FinalResultTarget {
  resultId: string
  label: string
}

/** 不传独立解题的 value/formula；名称由解题模型给出，独立性并非绝对。 */
export function writeInput(problemText: string, resultTargets: FinalResultTarget[]): Record<string, unknown> {
  return { '孩子的话': problemText, '最终结果清单': resultTargets }
}

/** 修基础检查的毛病：提供最终对象清单、检查问题和上一版页面。 */
export function repairInput(problemText: string, previous: Record<string, unknown>, errors: string[], resultTargets: FinalResultTarget[]): Record<string, unknown> {
  return {
    '孩子的话': problemText,
    '最终结果清单': resultTargets,
    '需要修改的上一版': { title: previous.title ?? '', facts: previous.facts ?? null, html: previous.html ?? '' },
    '程序检查没通过的地方': errors,
    '要求': '逐条改正后，输出完整的新 JSON 对象（结构与第一次相同，html 是改好的完整页面）。',
  }
}

/** 模型偶尔会把答案再包一层（content、action 等），这里拆开。 */
const WRAPPER_KEYS = ['content', 'action', 'response', 'result', 'answer']

function unwrapAnswer(parsed: unknown): unknown {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return parsed
  }
  for (const key of WRAPPER_KEYS) {
    const inner = (parsed as Record<string, unknown>)[key]
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return unwrapAnswer(inner)
    }
  }
  return parsed
}

/**
 * 真实模型的调用入口。解题、写页面用不同时限与温度；写页面带输出上限 24000（卡上定稿的初值）
 * 和截断探测——被截断的页面必然不完整，shapeChecks 会拿截断标记退回重写。
 * token 用量随写页面的答案一并带回（卡要求 checkReport 记 token；截断标记同理），解题的不记。
 */
export function createFreePageAsk(model: string): FreePageAsk {
  return async (tag, input) => {
    const isWrite = tag !== 'solve'
    let truncated = false
    let usage: { prompt: number; completion: number } | null = null
    let parsed: unknown
    try {
      const content = await callChatCompletion({
        model,
        purpose: isWrite ? 'freepage-write' : 'freepage-solve',
        temperature: isWrite ? WRITE_TEMPERATURE : SOLVE_TEMPERATURE,
        timeoutMs: isWrite ? WRITE_TIMEOUT_MS : SOLVE_TIMEOUT_MS,
        jsonMode: true,
        system: isWrite ? WRITE_SYSTEM : SOLVE_SYSTEM,
        user: JSON.stringify(input),
        maxTokens: isWrite ? WRITE_MAX_TOKENS : undefined,
        onFinish: isWrite
          ? (info) => {
              truncated = info.truncated
              usage = info.usage
            }
          : undefined,
      })
      parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ''))
    } catch (error) {
      // 供应商空响应、超时、断流，或输出被截断导致 JSON 不完整：写页面交回软失败，由检查触发重写；
      // 解题失败仍当错误抛出。
      if (!isWrite) {
        throw error
      }
      return writeSoftFailureOf(error)
    }
    const answer = unwrapAnswer(parsed)
    if (!isWrite || !answer || typeof answer !== 'object' || Array.isArray(answer)) {
      return answer
    }
    // 截断标记带进答案：shapeChecks 对 truncated:true 退回重写，页面残缺不该按「检查不过」的文案处理。
    return { ...(answer as Record<string, unknown>), truncated: truncated || undefined, usage: usage ?? undefined }
  }
}
