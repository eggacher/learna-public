/** 百度切题坐标校验与换算：非法点不能靠后处理夹紧后冒充合法题框。 */
import type { DetectedBox } from '../ports'
import { asRecord } from '../unknown-record'

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function boxOfPolygon(points: unknown, pageWidth: number, pageHeight: number): DetectedBox | null {
  if (!Array.isArray(points) || points.length < 3 || !validPageSize(pageWidth, pageHeight)) {
    return null
  }
  const coordinates: { x: number; y: number }[] = []
  for (const point of points) {
    const record = asRecord(point)
    if (!record || !isFiniteNumber(record.x) || !isFiniteNumber(record.y) ||
      record.x < 0 || record.y < 0 || record.x > pageWidth || record.y > pageHeight) {
      return null
    }
    coordinates.push({ x: record.x, y: record.y })
  }
  const left = Math.min(...coordinates.map((point) => point.x))
  const top = Math.min(...coordinates.map((point) => point.y))
  const right = Math.max(...coordinates.map((point) => point.x))
  const bottom = Math.max(...coordinates.map((point) => point.y))
  return boxOfRectangle({ left, top, width: right - left, height: bottom - top }, pageWidth, pageHeight)
}

export function boxOfRectangle(value: unknown, pageWidth: number, pageHeight: number): DetectedBox | null {
  const record = asRecord(value)
  if (!record || !validPageSize(pageWidth, pageHeight)) {
    return null
  }
  const { left, top, width, height } = record
  if (!isFiniteNumber(left) || !isFiniteNumber(top) || !isFiniteNumber(width) || !isFiniteNumber(height) ||
    left < 0 || top < 0 || width <= 0 || height <= 0 ||
    left + width > pageWidth || top + height > pageHeight) {
    return null
  }
  return { x: left / pageWidth * 100, y: top / pageHeight * 100,
    width: width / pageWidth * 100, height: height / pageHeight * 100 }
}

export function validPageSize(width: number, height: number): boolean {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
}
