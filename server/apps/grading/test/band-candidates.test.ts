/** 双栏候选保持阅读序与完整纵向作答空间，题数来自检测而非固定参数。 */
import { expect, it } from 'vitest'
import { parseBaiduCuts } from '../src/pipeline/providers/baidu-cut-response'
import { proposeQuestionBands } from '../src/pipeline/segmentation/band-candidates'
import { auditObservedLayout } from '../src/pipeline/segmentation/layout-audit'
import captured from './fixtures/baidu-two-column-observations.json'
function cuts() {
  return parseBaiduCuts(structuredClone(captured.response), {
    image: Buffer.from('test'), contentType: 'image/jpeg', width: captured.width, height: captured.height,
  })
}
it('候选保留前置例题区域并按左栏到右栏生成八个题号', () => {
  const proposals = proposeQuestionBands(cuts())
  expect(proposals.map((proposal) => proposal.number)).toEqual([null, 1, 2, 3, 4, 5, 6, 7, 8])
  expect(proposals.find((proposal) => proposal.number === 4)!.box.y + proposals.find((proposal) => proposal.number === 4)!.box.height).toBe(100)
})
it('OCR 圈号题号仍进入候选', () => {
  const source = cuts()
  const word = source.flatMap((cut) => cut.observation!.elements).flatMap((element) => element.words)
    .find((entry) => entry.text.startsWith('(7)'))!
  word.text = '⑦)脱敏内容'
  expect(auditObservedLayout(source).anchors.some((anchor) => anchor.wordId === word.id && anchor.number === 7)).toBe(true)
  expect(proposeQuestionBands(source).filter((proposal) => proposal.number !== null)).toHaveLength(8)
})
