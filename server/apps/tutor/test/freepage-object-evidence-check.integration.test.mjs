/** 对象声明离线核对的真浏览器回归；标识存在不代表关系或图形语义正确。 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const executeFile = promisify(execFile)
const samples = '../../../docs/research/S23-自由页影子试跑样片/对象证据试验'

async function inspectEvidence(name) {
  const directory = await mkdtemp(join(tmpdir(), 's23-object-evidence-test-'))
  try {
    const output = join(directory, 'result.json')
    await executeFile(process.execPath, [
      'scripts/freepage-object-evidence-check.mjs', `${samples}/${name}.html`, `${samples}/${name}-evidence.json`, output,
    ], { timeout: 45_000 })
    return JSON.parse(await readFile(output, 'utf8'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

describe('自由页离线对象声明核对', () => {
  it('圆面积错误图中各幕声明均能找到：ID 一致不等于拼合正确', async () => {
    const result = await inspectEvidence('circle')
    expect(result.stages).toHaveLength(4)
    expect(result.unmatchedDeclaredStages).toEqual([])
    expect(result.stages.map((stage) => stage.missing)).toEqual([[], [], [], []])
    expect(result.stages[0].observed).toContain('radius')
    expect(result.stages[2].observed).toEqual(['arranged'])
  })

  it('植树候选：五幕的声明对象均能在实际 SVG 中找到', async () => {
    const result = await inspectEvidence('tree')
    expect(result.objectIds).toHaveLength(41)
    expect(result.stages).toHaveLength(5)
    expect(result.stages.map((stage) => stage.missing)).toEqual([[], [], [], [], []])
    expect(result.stages[3].observed).toHaveLength(41)
  })

  it('重复或未登记的对象声明不能当作有效证据', async () => {
    const directory = await mkdtemp(join(tmpdir(), 's23-object-evidence-invalid-'))
    try {
      const answer = JSON.parse(await readFile(`${samples}/circle-evidence.json`, 'utf8'))
      answer.visualEvidence.objects.push(answer.visualEvidence.objects[0])
      const invalid = join(directory, 'invalid.json')
      await writeFile(invalid, JSON.stringify(answer))
      await expect(executeFile(process.execPath, [
        'scripts/freepage-object-evidence-check.mjs', `${samples}/circle.html`, invalid, join(directory, 'result.json'),
      ])).rejects.toThrow()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
