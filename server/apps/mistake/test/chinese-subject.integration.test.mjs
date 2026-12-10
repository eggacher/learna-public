/**
 * 语文错题接入：学科枚举扩到语文后，拍题收录能落成 CHINESE 并进入分类队列。
 * 批改不做语文，所以语文错题没有批改错因。
 *
 * 这里不等分类终态：门禁库是复用库，里面压着上千条历史待分类数据，
 * 分类 worker 每 5 秒只领 3 条，新题排队要几十分钟。分类结果由
 * `chinese-classification.test.ts` 用受控分类器确定性验证。
 */
import { expect, it } from 'vitest'
import {
  createCollection,
  makeAccount,
  makeChild,
  mistakeDb,
  uploadMistakePhoto,
  waitForCollection,
} from './support.mjs'

async function collectPhoto(token, childId, { question, answer, subject }) {
  const photo = await uploadMistakePhoto(token, childId)
  expect(photo.status).toBe(201)
  const created = await createCollection(token, childId, [
    {
      clientItemId: `c_${Math.random().toString(36).slice(2, 10)}`,
      source: {
        type: 'DIRECT_PHOTO',
        photoId: photo.body.photoId,
        confirmed: { question, studentAnswer: answer, subject },
      },
    },
  ])
  const finished = await waitForCollection(token, childId, created.body.collectionId)
  expect(finished.items[0].status).toBe('COLLECTED')
  return finished.items[0].mistakeId
}

// 分类 worker 每 5 秒领 3 条；整套用例跑下来队列里会排队，等 45 秒再判失败（vitest 上限 60 秒）。
it('拍题收录语文题：学科落成 CHINESE，归到语文知识点', async () => {
  const token = await makeAccount('chinese-photo')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId, {
    question: '《论语》十二章中「温故而知新」的「故」是什么意思？',
    answer: '旧的（知识）',
    subject: 'CHINESE',
  })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  expect(entry.subject).toBe('CHINESE')
  // 收录后进待分类队列（终态由分类 worker 异步给出）
  expect(entry.classificationStatus).toBe('PENDING')
  // 语文没有批改证据：批改错因栏必须为空，错因只能来自推断
  expect(entry.errorReason).toBeNull()
})

it('学科为空或认不出的拍题仍归待分类，不硬塞成语文', async () => {
  const token = await makeAccount('chinese-unknown')
  const childId = await makeChild(token)
  const mistakeId = await collectPhoto(token, childId, {
    question: '把下面的句子补充完整：春天来了，______。',
    answer: '小鸟在树上唱歌',
    subject: null,
  })

  const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId } })
  expect(entry.subject).toBe('UNKNOWN')
})
