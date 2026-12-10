/** 拍题收录含图标记的入站校验与幂等摘要。 */
import { describe, expect, it } from 'vitest'
import { hashCollectionRequest, validateCollectionRequest } from '../src/mistakes/collection-request'

function requestWithDiagram(hasDiagram: unknown) {
  return {
    items: [{
      clientItemId: 'photo-1',
      source: {
        type: 'DIRECT_PHOTO',
        photoId: 'photo-1',
        confirmed: { question: '如图所示', hasDiagram },
      },
    }],
  }
}

describe('拍照收录含图标记', () => {
  it('保留孩子确认的有图和无图，并纳入幂等摘要', () => {
    const withDiagram = validateCollectionRequest(requestWithDiagram(true))
    const withoutDiagram = validateCollectionRequest(requestWithDiagram(false))
    expect(withDiagram[0]?.confirmed?.hasDiagram).toBe(true)
    expect(withoutDiagram[0]?.confirmed?.hasDiagram).toBe(false)
    expect(hashCollectionRequest(withDiagram)).not.toBe(hashCollectionRequest(withoutDiagram))
  })

  it('未提供时保留旧请求形态，不改变其幂等摘要', () => {
    const items = validateCollectionRequest(requestWithDiagram(undefined))
    expect(items[0]?.confirmed).not.toHaveProperty('hasDiagram')
  })

  it('拒绝非布尔类型的含图标记', () => {
    expect(() => validateCollectionRequest(requestWithDiagram('true'))).toThrow('含图标记无效')
  })
})
