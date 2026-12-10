/**
 * Executor 真实适配器（拍板 #5 下层）：每幕一个 ReAct 循环。
 *
 * 循环协议：模型每轮只许二选一——报工具调用 {"tool":...,"args":{...}}，
 * 或交幕 {"stage":{"commands":[...],"asserts":[...]}}。工具结果（数值）
 * 由本端注入对话，模型永远不见自己编的数落地。幕交上来后本端做
 * 机械校验（对象引用、断言可落地、讲解词长度），不校验数学——那是 Verifier 的事。
 */
import type { SceneCommand } from '@learna/contracts'
import { callChatCompletion } from '../../../tutor/pipeline/providers/llm-chat'
import type { ExecutorInput, ExecutedStage, ExecutorPort } from '../executor.port'
import { toSceneAssertion, type AssertSpec } from '../executor.port'
import { runTool, TOOL_SPECS } from '../toolbox'

const MODEL = () => process.env.TUTOR_ANIMATION_MODEL ?? process.env.TUTOR_CLASSIFIER_MODEL ?? 'deepseek-chat'
/** 单幕 ReAct 迭代上限：到了还没交幕按本幕失败处理（预算在编排层统一收口）。 */
const MAX_ITERATIONS_PER_STAGE = 8
/** 全脚本允许的对象 ID：模型引用范围外的对象直接拒收。 */
const OP_SET = new Set(['setVar', 'show', 'hide', 'movePoint', 'setProp'])

export function createLlmExecutor(): ExecutorPort {
  return {
    supportsFigures: false,
    async executeStage(input: ExecutorInput): Promise<ExecutedStage | null> {
      const thread: { role: 'user' | 'assistant'; content: string }[] = [
        { role: 'user', content: openingPrompt(input) },
      ]
      let llmCalls = 0
      for (let iteration = 0; iteration < MAX_ITERATIONS_PER_STAGE; iteration++) {
        let raw: string
        try {
          raw = await callChatCompletion({ model: MODEL(), purpose: 'execute', temperature: 0.1, system: SYSTEM, user: thread[thread.length - 1].content, })
          llmCalls += 1
        } catch {
          return null
        }
        const parsed = extractJson(raw)
        if (!parsed) {
          thread.push({ role: 'assistant', content: raw.slice(0, 400) })
          thread.push({ role: 'user', content: '这不是合法 JSON。请只输出 {"tool":...} 或 {"stage":...}。' })
          continue
        }
        if (parsed.tool !== undefined) {
          const toolName = typeof parsed.tool === 'string' ? parsed.tool : ''
          const args = readArgs(parsed.args)
          const result = runTool(toolName, args)
          thread.push({ role: 'assistant', content: JSON.stringify({ tool: toolName, args }) })
          thread.push({ role: 'user', content: `工具结果：${JSON.stringify(result)}\n继续：需要别的工具就再报，能交幕了就交幕。` })
          continue
        }
        if (parsed.stage !== undefined) {
          const outcome = parseStage(parsed.stage, input)
          if (!outcome.stage) {
            thread.push({ role: 'user', content: '幕不合法（对象引用越界/断言算不出/讲解词超长）。按上一条要求重交。' })
            continue
          }
          return { stage: outcome.stage, llmCalls, assertWarnings: outcome.warnings }
        }
        thread.push({ role: 'user', content: '既不是工具调用也不是幕。请只输出 {"tool":...} 或 {"stage":...}。' })
      }
      return null
    },
  }
}

const SYSTEM = [
  '你是小学数学讲解动画的分幕执行器。只输出严格 JSON。',
  '每轮二选一：',
  '1) 报工具调用：{"tool":"工具名","args":{...}}——数值一律用工具算，禁止自己心算后写进命令；',
  '2) 交幕：{"stage":{"commands":[...],"asserts":[...]}}。',
  '可用工具：' + TOOL_SPECS.map((spec) => `${spec.name}(${spec.params.join(',')}) ${spec.description}`).join('；') + '。',
  'commands 的形状：{"op":"setVar","name":..,"value":..} | {"op":"show"/"hide","target":"对象ID"} |',
  '{"op":"movePoint","target":"对象ID","x":..,"y":..} | {"op":"setProp","target":"对象ID","prop":"label/text/value/dashed","value":..}。',
  'asserts 的形状：{"kind":"equals","actual":{"source":"state","name":..},"expected":{"source":"state","name":..},"label":..} |',
  '{"kind":"integer","actual":{"source":"state"|"param","name":..},"label":..} | {"kind":"inRange","actual":{...},"min":..,"max":..,"label":..}。',
  '红线：命令里的数值必须来自工具结果；对象 ID 只能引用已知对象或你 setVar 的新状态名。',
].join('\n')

function openingPrompt(input: ExecutorInput): string {
  return [
    `题目：${input.problemText}`,
    input.canvasNotes ? `画布建议：${input.canvasNotes}` : '',
    `已知对象 ID（只能引用这些或你的新状态名）：${input.knownFigureIds.join('、') || '（无，先 setVar）'}`,
    `本幕 id：${input.stage.id}`,
    `讲解词（必须原样用）：${input.stage.narration}`,
    `这一幕要发生：${input.stage.intent}`,
    `本幕必须成立的检查：${input.stage.assertSpecs.join('；') || '（无硬性检查，可给 integer 检查）'}`,
    ...(input.feedback?.length ? [`上一轮验证意见（必须修正）：${input.feedback.join('；')}`] : []),
    '需要数值就先报工具。',
  ]
    .filter(Boolean)
    .join('\n')
}

interface StageParseOutcome {
  stage: {
    id: string
    narration: string
    commands: SceneCommand[]
    asserts: import('@learna/contracts').SceneAssertion[]
  } | null
  warnings: string[]
}

/** 幕解析：对象引用、op 名、断言可落地都要过；任何一条不合法整幕拒收（模型重交）。 */
function parseStage(raw: unknown, input: ExecutorInput): StageParseOutcome {
  const warnings: string[] = []
  if (!raw || typeof raw !== 'object') return { stage: null, warnings }
  const candidate = raw as Record<string, unknown>
  const narration = typeof candidate.narration === 'string' ? candidate.narration.slice(0, 80) : input.stage.narration
  const rawCommands = Array.isArray(candidate.commands) ? candidate.commands : []
  const commands: SceneCommand[] = []
  for (const entry of rawCommands) {
    const command = normalizeCommand(entry, input)
    if (command === null) return { stage: null, warnings }
    commands.push(command)
  }
  const rawAsserts = Array.isArray(candidate.asserts) ? candidate.asserts : []
  const asserts: import('@learna/contracts').SceneAssertion[] = []
  for (const entry of rawAsserts) {
    const spec = entry as Record<string, unknown>
    const kind = spec.kind
    if (kind !== 'equals' && kind !== 'integer' && kind !== 'inRange') {
      warnings.push(`未知断言类型 ${String(kind)}，已丢弃`)
      continue
    }
    const actual = readSource(spec.actual)
    if (!actual) {
      warnings.push(`断言 ${String(spec.label ?? '')} 缺 actual 来源，已丢弃`)
      continue
    }
    const assertion = toSceneAssertion({
      kind,
      actual,
      expected: readSource(spec.expected),
      min: typeof spec.min === 'number' ? spec.min : undefined,
      max: typeof spec.max === 'number' ? spec.max : undefined,
      label: typeof spec.label === 'string' && spec.label ? spec.label : `${input.stage.id} 检查`,
    })
    if (assertion === null) {
      warnings.push(`断言 ${String(spec.label ?? '')} 缺字段，已丢弃`)
      continue
    }
    asserts.push(assertion)
  }
  return {
    stage: {
      id: input.stage.id,
      narration,
      commands,
      asserts,
    },
    warnings,
  }
}

function normalizeCommand(entry: unknown, input: ExecutorInput): SceneCommand | null {
  if (!entry || typeof entry !== 'object') return null
  const command = entry as Record<string, unknown>
  const op = command.op
  if (typeof op !== 'string' || !OP_SET.has(op)) return null
  const target = typeof command.target === 'string' ? command.target : null
  if (op !== 'setVar') {
    if (!target || !input.knownFigureIds.includes(target)) return null
  }
  switch (op) {
    case 'setVar': {
      const name = typeof command.name === 'string' && command.name ? command.name : null
      const value = command.value
      if (!name || typeof value !== 'number' || !Number.isFinite(value)) return null
      return { op: 'setVar', name, value }
    }
    case 'show':
    case 'hide':
      return { op, target: target! }
    case 'movePoint': {
      if (typeof command.x !== 'number' || typeof command.y !== 'number') return null
      return { op: 'movePoint', target: target!, x: command.x, y: command.y }
    }
    case 'setProp': {
      const prop = command.prop
      const value = command.value
      if (typeof prop !== 'string' || !['label', 'text', 'value', 'dashed'].includes(prop)) return null
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null
      return { op: 'setProp', target: target!, prop, value }
    }
    default:
      return null
  }
}

function readSource(raw: unknown): { source: 'state' | 'param'; name: string } | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const source = raw as Record<string, unknown>
  if (source.source !== 'state' && source.source !== 'param') return undefined
  if (typeof source.name !== 'string' || !source.name) return undefined
  return { source: source.source, name: source.name }
}

function readArgs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {}
  const args: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') args[key] = value
  }
  return args
}

function extractJson(raw: string): Record<string, unknown> | null {
  const withoutFence = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim()
  try {
    const parsed: unknown = JSON.parse(withoutFence)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}
