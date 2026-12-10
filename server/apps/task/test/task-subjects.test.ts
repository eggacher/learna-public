/** BUG-001：学科清单扩展后，前后端都按同一份契约校验，不再静默回落英语。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TASK_SUBJECT_VALUES, TASK_SUBJECTS, type TaskSubject } from '@learna/contracts'
import { PhotoRecognitionService } from '../src/tasks/photo-recognition.service'
import { validateCreateTask } from '../src/tasks/task-validation'

const image = { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mimetype: 'image/jpeg' }
const service = new PhotoRecognitionService()

function modelReturns(items: unknown) {
  vi.stubEnv('VISION_API_KEY', 'test-key')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items }) } }],
  }), { status: 200 })))
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('BUG-001 任务学科清单', () => {
  it('契约包含中学副科、历史与其他，枚举值彼此不重复', () => {
    expect(TASK_SUBJECT_VALUES).toEqual([
      'MATH', 'CHINESE', 'ENGLISH', 'MORALITY', 'HISTORY', 'GEOGRAPHY', 'PHYSICS', 'CHEMISTRY', 'BIOLOGY', 'OTHER',
    ])
    const labels = TASK_SUBJECTS.map((subject) => subject.label)
    expect(new Set(labels).size).toBe(labels.length)
    const aliases = TASK_SUBJECTS.flatMap((subject) => subject.aliases)
    expect(new Set(aliases).size).toBe(aliases.length)
  })

  it('手动创建接受全部契约学科，拒绝清单外的值', () => {
    for (const subject of TASK_SUBJECT_VALUES) {
      expect(validateCreateTask({ title: '练习册 P10', subject }).subject).toBe(subject)
    }
    for (const subject of ['道法', 'science', '', null, 1, undefined]) {
      expect(() => validateCreateTask({ title: '练习册 P10', subject })).toThrow(
        expect.objectContaining({ type: 'TASK_SUBJECT_INVALID' }),
      )
    }
  })

  it('拍照草稿保留副科与其他，未知仍为 null，清单外的字符串被拒绝', async () => {
    const items = [
      { title: '道法练习册 P10', subject: 'MORALITY' },
      { title: '历史背诵', subject: 'HISTORY' },
      { title: '生物观察日记', subject: 'BIOLOGY' },
      { title: '手抄报', subject: 'OTHER' },
      { title: '看不清归属的练习', subject: null },
    ]
    modelReturns(items)
    await expect(service.recognize(image)).resolves.toEqual({ items })

    modelReturns([{ title: '练习', subject: '道法' }])
    await expect(service.recognize(image)).rejects.toMatchObject({ type: 'TASK_PHOTO_RESULT_INVALID' })
  })

  it('提示词写明全部学科及单字简称，并要求道法等分组正确继承', async () => {
    modelReturns([])
    await service.recognize(image)
    const prompt: string = JSON.parse(vi.mocked(fetch).mock.calls[0]![1]!.body as string).messages[0].content[0].text
    for (const subject of TASK_SUBJECTS) {
      expect(prompt).toContain(`${subject.label}映射 ${subject.value}`)
      for (const alias of subject.aliases) {
        expect(prompt).toContain(alias)
      }
    }
    expect(prompt).toContain('“道：练习册 P10；下一行背诵”两项均为 MORALITY')
    expect(prompt).toContain('subject 填 OTHER')
    const typed: TaskSubject = 'MORALITY'
    expect(TASK_SUBJECT_VALUES).toContain(typed)
  })
})
