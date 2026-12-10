/**
 * 出题适配器：同一知识点换一道同难度的新题，不重出原题。
 * 输出必须是可解析的 JSON；字段缺一条就视为生成失败（宁可退避重试，也不给孩子半道题）。
 */
import type { GeneratedQuestion, GenerationInput, GenerationPort } from '../generation.port'
import { chatCompletion, parseJsonContent } from './chat'
import { buildTextPrompt } from './text-prompt'
import { verifyDiagramQuestion } from '../diagram-template'

export function createLlmGenerator(): GenerationPort {
  return {
    async generate(input: GenerationInput): Promise<GeneratedQuestion> {
      if (input.sourceImage) {
        if (input.subject !== 'MATH') {
          throw new Error('REVIEW_DIAGRAM_UNSUPPORTED')
        }
        return generateDiagramQuestion(input, input.sourceImage)
      }
      const prompt = buildTextPrompt(input)

      const content = await chatCompletion([{ role: 'user', content: prompt }], 'generate')
      const parsed = parseJsonContent(content)
      const question = toGeneratedQuestion(parsed, input)
      if (!question) {
        // JSON 坏了或字段缺失：抛固定码，由 worker 退避重试；不落半成品题。
        throw new Error('REVIEW_QUESTION_GENERATION_FAILED')
      }
      return question
    },
  }
}

/** 看原图选受支持的模板，题干和答案以程序核对结果为准。 */
async function generateDiagramQuestion(
  input: GenerationInput,
  image: { content: Buffer; contentType: string },
): Promise<GeneratedQuestion> {
  const prompt = [
    '请看原题图片，出一道与原题同知识点、同题型的新题，不得照抄原题。',
    '只支持表格 TABLE、条形统计图 BAR_CHART、折线统计图 LINE_CHART、扇形统计图 PIE_CHART、路线图 ROUTE、线段图 LINE_SEGMENT、矩形 RECTANGLE、直角三角形 RIGHT_TRIANGLE，以及圆柱侧面展开图 CYLINDER_NET；如果原题不适合这些模板，返回 {"tier":"C"}。',
    '支持的问法是读取一个数据 READ、两个数据求和 SUM、两个数据求差 DIFFERENCE、两个数据求平均 AVERAGE、两个数据求较大值 MAX；平均数必须为整数。扇形图单位必须为 % 且所有数值合计为 100；折线图横轴标签不超过四个字。',
    '新题必须仅用一个问法；除圆柱体积保留π外，答案必须为非负整数，图中数据与题目条件必须一致。',
    '提示不能泄露答案；讲解只解释新题数据并与标准答案一致，不得复述照片上的孩子作答或订正。',
    '禁止输出 SVG、HTML 或图片；输出严格 JSON：',
    '{"tier":"A","diagram":{"type":"TABLE、BAR_CHART、LINE_CHART或PIE_CHART","title":"图表标题","unit":"单位","entries":[{"label":"类别","value":整数}],"operation":"READ、SUM、DIFFERENCE、AVERAGE或MAX","selected":[选中类别的零起始下标]},"standardAnswer":"最终数字","hint":"提示","explanation":"讲解"}',
    '路线图或线段图的 diagram 格式为 {"type":"ROUTE或LINE_SEGMENT","points":["起点","中点","终点"],"segments":[每一段的正整数长度],"from":起点下标,"to":终点下标,"unit":"单位"}，只问连续段长度之和。',
    '平面几何图的 diagram 格式为 {"type":"RECTANGLE或RIGHT_TRIANGLE","width":正整数,"height":正整数,"operation":"AREA或PERIMETER","unit":"cm"}；三角形只支持 AREA 且面积必须为整数。',
    '圆柱侧面展开图的 diagram 格式为 {"type":"CYLINDER_NET","radius":整数,"height":整数,"unit":"cm"}，长始终对应底面周长，标准答案为体积（例如 32π）。',
    `原题：${input.sourceQuestion ?? '无'}`,
    `学科：${input.subject}`,
    input.gradeLevel ? `年级：${input.gradeLevel}` : '',
    input.knowledgePointPath ? `知识点：${input.knowledgePointPath}` : '',
  ].filter(Boolean).join('\n')
  const content = await chatCompletion([{ role: 'user', content: [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: `data:${image.contentType};base64,${image.content.toString('base64')}` } },
  ] }], 'generate-diagram')
  const parsed = parseJsonContent(content)
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('REVIEW_QUESTION_GENERATION_FAILED')
  }
  const fields = parsed as Record<string, unknown>
  if (fields.tier === 'B' || fields.tier === 'C') {
    // B 档原图可能泄漏作答，首版与 C 档一样不向孩子提供。
    throw new Error('REVIEW_DIAGRAM_UNSUPPORTED')
  }
  if (fields.tier !== 'A' || !fields.diagram || typeof fields.diagram !== 'object' ||
      typeof fields.standardAnswer !== 'string' || !fields.standardAnswer.trim() ||
      typeof fields.hint !== 'string' || !fields.hint.trim() ||
      typeof fields.explanation !== 'string' || !fields.explanation.trim()) {
    throw new Error('REVIEW_QUESTION_GENERATION_FAILED')
  }
  const verified = verifyDiagramQuestion(fields.diagram, fields.standardAnswer)
  if (!verified) {
    throw new Error('REVIEW_DIAGRAM_UNSUPPORTED')
  }
  return {
    question: verified.question,
    diagram: verified.diagram,
    standardAnswer: verified.standardAnswer,
    judgeable: true,
    hint: fields.hint.trim(),
    explanation: fields.explanation.trim(),
    mainKnowledgePointPath: input.knowledgePointPath,
  }
}

/** 严格校验生成结果：五个字段都要到位，题干与答案不能为空。 */
export function toGeneratedQuestion(parsed: unknown, input: GenerationInput): GeneratedQuestion | null {
  if (!parsed || typeof parsed !== 'object') return null
  const fields = parsed as Record<string, unknown>
  const question = typeof fields.question === 'string' ? fields.question.trim() : ''
  const standardAnswer = typeof fields.standardAnswer === 'string' ? fields.standardAnswer.trim() : ''
  const hint = typeof fields.hint === 'string' ? fields.hint.trim() : ''
  const explanation = typeof fields.explanation === 'string' ? fields.explanation.trim() : ''
  if (!question || !standardAnswer || !hint || !explanation) return null
  return {
    question,
    standardAnswer,
    judgeable: fields.judgeable === true,
    hint,
    explanation,
    mainKnowledgePointPath: input.knowledgePointPath,
  }
}
