/**
 * 通用演示的提示词与模型调用入口（S18 通用道）。
 *
 * 分工沿用研究结论：模型只读题面条件、提剪法和整体摆法；数值、坐标、方向、是否成立全由算核求出。
 * 提示开头的【角色】标记用来区分调用用途（台账按它归类，单测的替身也按它作答）。
 */
import { callChatCompletion } from '../../tutor/pipeline/providers/llm-chat'

export type GeneralPromptTag = 'router' | 'pieces-plan' | 'pieces-act' | 'wedges'

/** 问一次模型，返回解析后的 JSON 对象。生产走真实模型，门禁与单测换成按脚本作答的替身。 */
export type GeneralAsk = (tag: GeneralPromptTag, input: Record<string, unknown>) => Promise<unknown>

const ROUTER = [
  '你判断这道题适合哪种演示，并从题面读出条件。只输出 {"kind":"pieces 或 wedges 或 none","params":{...}}。',
  '「孩子的原话」是孩子怎么说这道题的；只提出一个知识点或推理过程（比如「圆面积的推理过程」）也属于 wedges，没给的数填 null。',
  '- pieces：一张矩形纸沿横线或竖线剪开，碎片可以转直角、平移，最后拼成另一个长方形。params：{"source":[原纸横的厘米数,竖的厘米数],"target":[目标横的厘米数,竖的厘米数],"cuts":题目允许剪几刀（没说就填 3）,"pieces":题目要求分成几块（没说就填 null）}。',
  '- wedges：把有中心的图形（圆，或边数为偶数的正多边形）切成一样大的小块，沿斜边贴合、轮流朝上朝下排成一条。params：{"kind":"arc（圆）或 chord（正多边形）","counts":[份数，圆填两级递增的偶数，正多边形只填它的边数],"radius":题目给出的半径（给的是直径就取一半），没给就填 null}。',
  '- none：两种都不是，或者题目要的是别的。params：{"reason":"一句话说明为什么不做"}。',
  '忠实原题：数字、单位、条件都照题目，不补条件、不改题。',
].join('\n')

const PIECES_PLAN = [
  '你先提出一种值得尝试的剪法。只考虑沿横线或竖线剪、碎片可以转直角和平移。成不成由后面的逐步执行和核验来判定，这里不用下结论。',
  '输出 {"cuts":[{"id":"p","axis":"x或y","at":整数}],"arrangement":"剪开后每块放到哪里"}。',
  '第一刀作用在原纸 p 上，at 是距它左边缘（x）或下边缘（y）的格数；后面的刀写它作用的那一块（例如 p1），at 相对那一块自己的左边缘或下边缘。',
  '确实想不出怎么剪时，输出 {"feasible":false,"why":"原因"}。',
].join('\n')

const PIECES_ACT = [
  '你一步步执行切拼，每次只提交一个动作，随后会看到实际结果。',
  '动作格式：',
  '- 剪开 {"op":"split","id":"碎片id","axis":"x或y","at":距这块碎片左边缘(x)或下边缘(y)的整数格数}。剪开后原碎片消失，变成 id 加 "0"（左半或下半）和 id 加 "1"（右半或上半）。',
  '- 整体摆法 {"op":"arrange","candidates":[{"layout":[["碎片id","碎片id"],["碎片id"]]}, …]}。剪完后用它提交摆放。layout 从上到下列出每一行，每行从左到右写碎片 id。每块转不转不用你操心：程序会把每块转或不转的各种组合都试一遍，取能排满目标的。一次可以列几种不同的分行、叠放方式（最多 8 种，从最有可能的排起），程序逐一核对，用第一种刚好排满目标的。只有一种就只写一个。',
  '- 从头再来 {"op":"reset"}：纸恢复成一张完整的原纸，可以重新决定怎么剪。觉得剪的位置或块的大小根本排不出目标时用。',
  '- 实在做不出 {"stop":true,"why":"原因"}。',
  '下面两种是逐步摆放，只在整体摆法表达不了时才用：',
  '- 贴着另一块摆放 {"op":"place","id":"碎片id","turn":0或1,"against":"另一块碎片id","side":"above或below或left或right"}。',
  '- 按坐标摆放 {"op":"place","id":"碎片id","turn":0或1,"x":整数,"y":整数}。x,y 是摆放后碎片左下角的位置；目标长方形的左下角在 (0,0)。',
  '- turn 说的是这块碎片最终的方向：0 是剪下来时的方向，1 是转 90 度（宽高互换）。',
  '要求：',
  '- 先根据目标的宽和高想清楚要剪成几块、每块多大、怎么排，再动手。',
  '- 凑满目标的办法：每一行里各块的宽度加起来要等于目标的宽，各行的高度加起来要等于目标的高。',
  '- 「还可以剪」是 0 时说明刀数已经用完，不要再剪，该提交整体摆法了。',
  '- 「观察」如实告诉你上一步的结果。不要重复已经失败过的摆法。',
  '- 碎片 id 逐字照抄「碎片」里的 id。',
].join('\n')

const WEDGES = [
  '每一块是一个三角形骨架：尖端 O 在中心，右端 R、左端 L 在外边上。三条边编号：0 = O 到 R，1 = R 到 L（外边），2 = L 到 O。',
  '要把这些块排成连续的水平条带：相邻两块沿一条边反向贴合，外边朝上或朝下、保持水平。',
  '约束规则：',
  '- 用来贴合的边（joins）不能同时是保持水平的外边（level），所以 joins 与 level 不能同号。',
  '- 两条边要能贴合必须等长。',
  '- 排成条带时每一块都要和左右两块分别贴合，所以 joins 里必须同时有两条径向边；只有外边 1 保持水平。',
  '输出 {"joins":[用来贴合的边号],"level":[保持水平的边号],"direction":1或-1}。',
].join('\n')

export const GENERAL_PROMPTS: Record<GeneralPromptTag, string> = {
  router: `【router】\n${ROUTER}`,
  'pieces-plan': `【pieces-plan】\n${PIECES_PLAN}`,
  'pieces-act': `【pieces-act】\n${PIECES_ACT}`,
  wedges: `【wedges】\n${WEDGES}`,
}

export const GENERAL_MODEL_PURPOSE: Record<GeneralPromptTag, string> = {
  router: 'general-router',
  'pieces-plan': 'general-pieces',
  'pieces-act': 'general-pieces',
  wedges: 'general-wedges',
}

/**
 * 发给模型的系统提示。供应商的 JSON 模式要求提示里出现「json」一词，否则直接拒答（HTTP 400）——
 * 研究阶段踩过，这里统一补上，不靠每条提示自己记得。
 */
export function generalSystemPrompt(tag: GeneralPromptTag): string {
  return `${GENERAL_PROMPTS[tag]}\n只输出一个 JSON 对象。`
}

/** 真实模型的调用入口：统一开 JSON 输出。模型偶尔会把答案再包一层（content、action 等），这里拆开。 */
export function createGeneralAsk(model: string): GeneralAsk {
  return async (tag, input) => {
    const content = await callChatCompletion({
      model,
      purpose: GENERAL_MODEL_PURPOSE[tag],
      temperature: 0.1,
      // 动画是回应落库后异步生成的，不挡文字回应；超时给到和研究回放一样的 45 秒。
      timeoutMs: 45_000,
      jsonMode: true,
      system: generalSystemPrompt(tag),
      user: JSON.stringify(input),
    })
    return unwrapAnswer(JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, '')))
  }
}

const WRAPPER_KEYS = ['content', 'action', 'response', 'result', 'answer']

export function unwrapAnswer(parsed: unknown): unknown {
  if (!isRecord(parsed)) {
    return parsed
  }
  for (const key of WRAPPER_KEYS) {
    if (isRecord(parsed[key])) {
      return unwrapAnswer(parsed[key])
    }
  }
  return parsed
}

/** 模型的回答一律当 unknown 收，用这些小函数窄化类型。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function readIndex(value: unknown): number | null {
  const number = readNumber(value)
  return number !== null && Number.isInteger(number) ? number : null
}

export function readText(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}
