/**
 * 裸 LaTeX 补定界符（2026-12-08 拍板 A）：收录写入时就补齐，历史数据走运维入口。
 *
 * 门禁栈用受控替身，识别模型不参与；这里直接构造「模型返回裸 LaTeX」的输入，
 * 验证落库、详情、去重与运维入口四个面。
 */
import { expect, it } from 'vitest'
import {
  createCollection,
  makeAccount,
  makeChild,
  mistakeDb,
  mistakeUrl,
  reportSource,
  request,
  seedGradingReport,
  uploadMistakePhoto,
  waitForCollection,
} from './support.mjs'

const internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

/** 裸 LaTeX 的题干与作答：模型偶尔漏掉 `$…$`，前端只渲染定界符内的公式。 */
const BARE_QUESTION = '(4) 2\\frac{1}{4}x=3.'
const NORMALIZED_QUESTION = '(4) 2$\\frac{1}{4}$x=3.'
const BARE_ANSWER = '2-\\frac{1}{4}x=3；x=-4'
const NORMALIZED_ANSWER = '2-$\\frac{1}{4}$x=3；x=-4'

async function normalizeLatex(body, token = internalToken) {
  const response = await fetch(`${mistakeUrl}/internal/mistakes/normalize-latex`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

/** 拍题收录一道带裸 LaTeX 的题；hasDiagram 显式给 false，才能按指纹跨来源去重。 */
async function collectBareLatexPhoto(token, childId, question = BARE_QUESTION) {
  const photo = await uploadMistakePhoto(token, childId)
  expect(photo.status).toBe(201)
  const created = await createCollection(token, childId, [
    {
      clientItemId: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source: {
        type: 'DIRECT_PHOTO',
        photoId: photo.body.photoId,
        confirmed: { question, studentAnswer: BARE_ANSWER, hasDiagram: false },
      },
    },
  ])
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  return { item: finished.items[0], finished }
}

it('拍题收录落库时就补齐定界符：详情题干与作答都能渲染', async () => {
  const token = await makeAccount('latex-photo')
  const childId = await makeChild(token)
  const { item } = await collectBareLatexPhoto(token, childId)
  expect(item.status).toBe('COLLECTED')

  const detail = await request(`/children/${childId}/mistakes/${item.mistakeId}`, { token })
  expect(detail.status).toBe(200)
  expect(detail.body.question).toBe(NORMALIZED_QUESTION)
  expect(detail.body.studentAnswer).toBe(NORMALIZED_ANSWER)

  // 指纹按补齐后的题干算：同一道题换个照片再收仍是重复，不会多一条
  const again = await collectBareLatexPhoto(token, childId)
  expect(again.item.status).toBe('DUPLICATE')
  expect(again.item.mistakeId).toBe(item.mistakeId)
})

it('批改来源的题干同样在收录时补齐', async () => {
  const token = await makeAccount('latex-graded')
  const childId = await makeChild(token)
  const seed = await seedGradingReport(childId, [
    { result: 'WRONG', question: BARE_QUESTION, studentAnswer: BARE_ANSWER, errorReason: '把 2\\frac{1}{4} 看成了 2+\\frac{1}{4}' },
  ])
  const created = await createCollection(token, childId, [reportSource(seed.reportId, seed.frameIds[0])])
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  expect(finished.items[0].status).toBe('COLLECTED')

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: finished.items[0].mistakeId } })
  expect(entry.question).toBe(NORMALIZED_QUESTION)
  expect(entry.studentAnswer).toBe(NORMALIZED_ANSWER)
  // 批改错因里的小数同样补齐，详情页「这一步哪里错了」才不露原文
  expect(entry.errorReason).toBe('把 2$\\frac{1}{4}$ 看成了 2+$\\frac{1}{4}$')
})

it('运维入口修历史数据：补齐文本、重算指纹，重复调用不再改', async () => {
  const token = await makeAccount('latex-repair')
  const childId = await makeChild(token)
  const { item } = await collectBareLatexPhoto(token, childId)
  // 模拟 2026-12-08 之前收录的存量题：库里是裸 LaTeX，指纹也还是按裸文本算的
  await mistakeDb.mistakeEntry.update({
    where: { id: item.mistakeId },
    data: { question: BARE_QUESTION, studentAnswer: BARE_ANSWER, fingerprint: 'legacy-fingerprint' },
  })

  const repaired = await normalizeLatex({ childId })
  expect(repaired.status).toBe(200)
  expect(repaired.body).toMatchObject({ scanned: 1, updated: 1, hasMore: false })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: item.mistakeId } })
  expect(entry.question).toBe(NORMALIZED_QUESTION)
  expect(entry.studentAnswer).toBe(NORMALIZED_ANSWER)
  // 指纹跟着重算：不重算的话同题重收会算出另一个指纹，去重失效
  expect(entry.fingerprint).not.toBe('legacy-fingerprint')
  const again = await collectBareLatexPhoto(token, childId)
  expect(again.item.status).toBe('DUPLICATE')

  // 幂等：文本已经补齐，再跑一次扫到但不再写库
  const second = await normalizeLatex({ childId })
  expect(second.body).toMatchObject({ scanned: 1, updated: 0, hasMore: false })
})

it('运维入口只认内部令牌，参数不合法直接 400', async () => {
  const denied = await normalizeLatex({}, '')
  expect(denied.status).toBe(401)

  for (const body of [{ limit: 0 }, { limit: 501 }, { limit: 1.5 }, { childId: 7 }]) {
    const rejected = await normalizeLatex(body)
    expect(rejected.status, JSON.stringify(body)).toBe(400)
    expect(rejected.body.type).toBe('MISTAKE_INVALID_BODY')
  }
})
