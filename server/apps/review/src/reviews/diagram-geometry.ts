/** 几何与路径模板：按受限尺寸和连续线段计算新题答案。 */
import type { ReviewQuestionDiagram } from '@learna/contracts'

export interface VerifiedDiagramQuestion {
  diagram: ReviewQuestionDiagram
  question: string
  standardAnswer: string
}

/** 仅支持可独立验算的矩形与直角三角形；不推断未给出的斜边。 */
export function verifyPlaneGeometry(fields: Record<string, unknown>, modelAnswer: string): VerifiedDiagramQuestion | null {
  const { type, width, height, operation, unit } = fields
  if ((type !== 'RECTANGLE' && type !== 'RIGHT_TRIANGLE') ||
      (operation !== 'AREA' && operation !== 'PERIMETER') ||
      (type === 'RIGHT_TRIANGLE' && operation !== 'AREA') || unit !== 'cm' ||
      typeof width !== 'number' || !Number.isSafeInteger(width) || width < 1 || width > 50 ||
      typeof height !== 'number' || !Number.isSafeInteger(height) || height < 1 || height > 50 ||
      width > height * 5 || height > width * 5) {
    return null
  }
  const answer = operation === 'PERIMETER' ? 2 * (width + height) : width * height / (type === 'RIGHT_TRIANGLE' ? 2 : 1)
  if (!Number.isSafeInteger(answer)) {
    return null
  }
  const normalized = modelAnswer.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  const answerUnit = operation === 'AREA' ? '平方厘米' : '厘米'
  const latinUnit = operation === 'AREA' ? 'cm2' : 'cm'
  if (normalized !== String(answer) && normalized !== `${answer}${answerUnit}` && normalized !== `${answer}${latinUnit}`) {
    return null
  }
  const shape = type === 'RECTANGLE' ? '长方形' : '直角三角形'
  const dimension = type === 'RECTANGLE' ? '相邻两条边' : '两条直角边'
  const target = operation === 'AREA' ? '面积' : '周长'
  return {
    diagram: { type, width, height, operation, unit },
    question: `如图，${shape}的${dimension}分别为${width}厘米和${height}厘米，求${target}（单位：${answerUnit}）。`,
    standardAnswer: String(answer),
  }
}

/** 路线和分段线段只支持连续段求和，题干、标注与答案均来自同一组数据。 */
export function verifySegmentPath(fields: Record<string, unknown>, modelAnswer: string): VerifiedDiagramQuestion | null {
  if ((fields.type !== 'ROUTE' && fields.type !== 'LINE_SEGMENT') || !Array.isArray(fields.points) ||
      fields.points.length < 2 || fields.points.length > 5 || !Array.isArray(fields.segments) ||
      fields.segments.length !== fields.points.length - 1) {
    return null
  }
  const points: string[] = []
  for (const value of fields.points) {
    const point = readSafeLabel(value, 4)
    if (!point) {
      return null
    }
    points.push(point)
  }
  if (new Set(points).size !== points.length || fields.segments.some((segment) =>
    typeof segment !== 'number' || !Number.isSafeInteger(segment) || segment < 1 || segment > 1000)) {
    return null
  }
  const unit = readSafeLabel(fields.unit, 6)
  const from = fields.from
  const to = fields.to
  if (!unit || typeof from !== 'number' || !Number.isInteger(from) || typeof to !== 'number' ||
      !Number.isInteger(to) || from < 0 || to >= points.length || from >= to) {
    return null
  }
  const segments: number[] = fields.segments
  const totalLength = segments.reduce((total, segment) => total + segment, 0)
  // 图中按长度比例布点；空间不够放标签时拒绝而不是叠印或伪造比例。
  for (let index = 0; index < segments.length; index += 1) {
    const availableWidth = segments[index]! / totalLength * 340
    const segmentLabelWidth = `${segments[index]}${unit}`.length * 12 + 6
    const endpointLabelWidth = (points[index]!.length + points[index + 1]!.length) * 7.5 + 6
    if (availableWidth < Math.max(segmentLabelWidth, endpointLabelWidth)) {
      return null
    }
  }
  const answer = segments.slice(from, to).reduce((total, segment) => total + segment, 0)
  const normalized = modelAnswer.normalize('NFKC').replace(/\s+/g, '')
  if (normalized !== String(answer) && normalized !== `${answer}${unit}`) {
    return null
  }
  const question = fields.type === 'ROUTE'
    ? `沿图中路线从${points[from]}到${points[to]}一共是多少${unit}？`
    : `根据线段图，${points[from]}到${points[to]}的长度一共是多少${unit}？`
  return {
    diagram: { type: fields.type, points, segments, from, to, unit },
    question,
    standardAnswer: String(answer),
  }
}

/** 圆柱侧面展开图给定底面周长和高，避免两种卷法产生歧义。 */
export function verifyCylinderNet(fields: Record<string, unknown>, modelAnswer: string): VerifiedDiagramQuestion | null {
  const { radius, height } = fields
  if (typeof radius !== 'number' || !Number.isSafeInteger(radius) || radius < 1 || radius > 20 ||
      typeof height !== 'number' || !Number.isSafeInteger(height) || height < 1 || height > 30 || fields.unit !== 'cm') {
    return null
  }
  const coefficient = radius * radius * height
  const normalized = modelAnswer.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  if (!new Set([`${coefficient}π`, `${coefficient}pi`, `${coefficient}πcm3`, `${coefficient}πcm³`]).has(normalized)) {
    return null
  }
  const circumference = radius * 2
  return {
    diagram: { type: 'CYLINDER_NET', radius, height, unit: 'cm' },
    question: `如图，长方形的长为${circumference}π厘米，宽为${height}厘米。将长作为底面周长，围成圆柱的侧面，求圆柱的体积（结果保留π）。`,
    standardAnswer: `${coefficient}π`,
  }
}

/** 标签不能夹带格式代码，且限制长度以保证绘图可读。 */
export function readSafeLabel(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const label = value.trim()
  if (!label || label.length > maxLength || !/^[\p{L}\p{N}·（）()]+$/u.test(label)) {
    return null
  }
  return label
}
