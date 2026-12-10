/** 保存切题输入证据到私有存储，便于离线复现；证据归档失败不能伪装成已记录。 */
import type { StoragePort } from '../../storage/storage.port'
import { logger } from '@server/log'
import type { CutQuestion } from '../ports'
import { auditObservedLayout } from './layout-audit'

export async function saveLayoutEvidence(
  storage: StoragePort,
  processedStorageKey: string,
  cuts: CutQuestion[],
): Promise<void> {
  // 替身和旧供应商没有观测数据，不把它们的框当作 OCR 事实存档。
  if (!cuts.some((cut) => cut.observation)) {
    return
  }
  const audit = auditObservedLayout(cuts)
  const snapshot = {
    version: 1,
    coordinateSpace: 'processed-image-percent',
    processedStorageKey,
    cuts: cuts.map((cut) => ({ box: cut.box, observation: cut.observation ?? null })),
    audit,
  }
  // 文件名跟随本次处理图的不可变键，重试不会覆盖上一轮证据；不提供公开签名链接。
  await storage.put(`${processedStorageKey}.layout.json`, Buffer.from(JSON.stringify(snapshot)), 'application/json')
  logger.info('[grading] 切题证据已保存', JSON.stringify({
    cuts: cuts.length, anchors: audit.anchors.length, candidateColumns: audit.columns.length,
    issueCount: audit.issues.length,
  }))
}
