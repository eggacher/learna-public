/** 判图结果的真假与未知必须严格区分。 */
import { describe, expect, it } from 'vitest'
import { createFakeDiagramDetector, parseDiagramDetection } from '../src/mistakes/providers/vision-diagram-detector'

describe('视觉判图结果', () => {
  it('接受明确的有图、无图与未知', () => {
    expect(parseDiagramDetection('{"hasDiagram":true}')).toBe(true)
    expect(parseDiagramDetection('```json\n{"hasDiagram":false}\n```')).toBe(false)
    expect(parseDiagramDetection('{"hasDiagram":null}')).toBeNull()
  })

  it('缺失、非布尔或损坏的输出不伪装成无图', () => {
    for (const output of ['{}', '{"hasDiagram":"false"}', '坏数据', null]) {
      expect(() => parseDiagramDetection(output)).toThrow('MISTAKE_DIAGRAM_DETECTION_INVALID')
    }
  })

  it('默认替身不猜测图像内容', async () => {
    const detector = createFakeDiagramDetector()
    await expect(detector.detect({ image: Buffer.from('test'), contentType: 'image/jpeg' })).resolves.toBeNull()
  })
})
