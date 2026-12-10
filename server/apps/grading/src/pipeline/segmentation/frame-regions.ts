/** 单题区域存储边界：旧题兼容单框，新题保留正文和共同材料的独立区域。 */
import type { DetectedBox } from '../ports'
import { asRecord } from '../unknown-record'

export interface FrameRegions {
  regions: DetectedBox[]
  materials: DetectedBox[]
}

function readBox(value: unknown): DetectedBox {
  const box = asRecord(value)
  const numbers = box ? [box.x, box.y, box.width, box.height] : []
  if (!box || numbers.length !== 4 || !numbers.every((number) => typeof number === 'number' && Number.isFinite(number))) {
    throw new Error('FRAME_REGIONS_INVALID')
  }
  const [x, y, width, height] = numbers as [number, number, number, number]
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 100.001 || y + height > 100.001) {
    throw new Error('FRAME_REGIONS_INVALID')
  }
  return { x, y, width, height }
}

export function readFrameRegions(value: unknown, legacyBox: DetectedBox): FrameRegions {
  if (value === null || value === undefined) {
    return { regions: [legacyBox], materials: [] }
  }
  const record = asRecord(value)
  if (!record || !Array.isArray(record.regions) || record.regions.length === 0 ||
    !Array.isArray(record.materials) || record.regions.length + record.materials.length > 100) {
    throw new Error('FRAME_REGIONS_INVALID')
  }
  return { regions: record.regions.map(readBox), materials: record.materials.map(readBox) }
}
