/**
 * 资料录入查询与操作：上传（多文件）、列表、详情、删除/取消。
 *
 * 上传语义（拍板）：一次最多 10 个文件，每个文件独立成一份资料、独立解析、
 * 独立确认——单本教辅多单元拍照不会互相拖垮。初始 title 用文件名（去掉扩展名），
 * 抽取完成后被 LLM 生成的标题覆盖；确认页还可手改（B 步）。
 *
 * 删除/取消语义：QUEUED/PROCESSING 中的删除即「取消解析」，与 worker 竞争安全
 * （worker 领取后 findUnique 拿不到行就直接退出）；全状态可删，级联清板块/条目/向量块。
 */
import { Inject, Injectable } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { ProblemError, newId } from '@server/http'
import { EVENT_TYPES } from '@learna/contracts'
import { EVENT_BUS, makeEnvelope, type EventBus } from '@server/bus'
import { MaterialIndexService } from '../search/index.service'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { fileLabel, decodeFileName, sourceTypeOf, uploadKey } from '../storage/storage.keys'
import { toEntryData } from './payload-view'
import type { MaterialDetail, MaterialSectionView, MaterialSummary } from '@learna/contracts'

export const MAX_FILES_PER_UPLOAD = 10
export const MAX_FILE_SIZE = 50 * 1024 * 1024

interface UploadedFile {
  originalname: string
  buffer: Buffer
  mimetype: string
  size: number
}

@Injectable()
export class MaterialsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly index: MaterialIndexService,
  ) {}

  /** 批量上传：逐文件校验落盘建行；任一文件不合法整批拒绝（前端一次重选，不留半批）。 */
  async upload(
    childId: string,
    files: UploadedFile[] | undefined,
  ): Promise<{ materials: { id: string; title: string; status: string; duplicate?: boolean }[] }> {
    if (!files || files.length === 0) throw new ProblemError(400, 'MATERIAL_NO_FILES', '至少上传一个文件')
    if (files.length > MAX_FILES_PER_UPLOAD) throw new ProblemError(400, 'MATERIAL_TOO_MANY_FILES', `一次最多上传 ${MAX_FILES_PER_UPLOAD} 个文件`)
    // multer 按 latin1 解析 filename，中文名先还原成 UTF-8 再参与校验与落盘
    const decoded = files.map((file) => ({ ...file, originalname: decodeFileName(file.originalname) }))
    for (const file of decoded) {
      if (file.size > MAX_FILE_SIZE) throw new ProblemError(400, 'MATERIAL_FILE_TOO_LARGE', '单个文件不能超过 50MB')
      if (!sourceTypeOf(file.originalname, file.mimetype)) {
        throw new ProblemError(415, 'MATERIAL_UNSUPPORTED_FILE_TYPE', '只支持照片、PDF、Word 或纯文本')
      }
    }

    const created: { id: string; title: string; status: string; duplicate?: boolean }[] = []
    for (const file of decoded) {
      const fileHash = createHash('sha256').update(file.buffer).digest('hex')
      // 同孩子同文件重传去重（拍板）：查重在写盘前，重复字节不落盘不建行；
      // FAILED 视为家长重试，删旧重建走正常上传
      const existing = await this.prisma.materialFile.findFirst({
        where: { fileHash, material: { childId } },
        include: { material: true },
      })
      if (existing && existing.material.status !== 'FAILED') {
        created.push({
          id: existing.material.id,
          title: existing.material.title,
          status: existing.material.status,
          duplicate: true,
        })
        continue
      }
      if (existing) {
        await this.delete(childId, existing.material.id)
      }
      const materialId = newId()
      const key = uploadKey(childId, materialId, file.originalname)
      if (!key) throw new ProblemError(400, 'MATERIAL_INVALID_FILE_NAME', '文件名只能包含中英文、数字与常用符号')
      await this.storage.put(key, file.buffer, file.mimetype || 'application/octet-stream')
      // title 初始用文件名（去扩展名）：QUEUED/PROCESSING 期间列表可读；抽取后由 LLM 标题覆盖
      const initialTitle = file.originalname.replace(/\.[^.]+$/, '').slice(0, 60) || '教辅资料'
      await this.prisma.material.create({
        data: {
          id: materialId,
          childId,
          title: initialTitle,
          subject: 'UNKNOWN',
          sourceType: sourceTypeOf(file.originalname, file.mimetype) ?? 'TEXT',
          status: 'QUEUED',
          files: {
            create: {
              id: newId(),
              storageKey: key,
              fileType: fileLabel(file.originalname),
              fileHash,
              pageCount: null,
            },
          },
        },
      })
      created.push({ id: materialId, title: initialTitle, status: 'QUEUED' })
    }
    return { materials: created }
  }

  async list(childId: string, status: string | undefined, limit: number): Promise<{ materials: MaterialSummary[] }> {
    const rows = await this.prisma.material.findMany({
      where: { childId, ...(status ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
      include: { sections: { select: { _count: { select: { entries: true } } } } },
    })
    return {
      materials: rows.map((row) => ({
        id: row.id,
        childId: row.childId,
        title: row.title,
        subject: row.subject as MaterialSummary['subject'],
        sourceType: row.sourceType as MaterialSummary['sourceType'],
        status: row.status as MaterialSummary['status'],
        failureCode: row.failureCode ?? undefined,
        sectionCount: row.sections.length,
        entryCount: row.sections.reduce((sum, section) => sum + section._count.entries, 0),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    }
  }

  async detail(childId: string, materialId: string): Promise<MaterialDetail> {
    const row = await this.prisma.material.findFirst({
      where: { id: materialId, childId },
      include: {
        files: true,
        sections: { orderBy: { order: 'asc' }, include: { entries: { orderBy: { order: 'asc' } } } },
      },
    })
    if (!row) throw new ProblemError(404, 'MATERIAL_NOT_FOUND', '资料不存在或已删除')

    const sections: MaterialSectionView[] = row.sections.map((section) => ({
      id: section.id,
      label: section.label,
      order: section.order,
      entries: section.entries.map((entry) => {
        const kind = entry.kind as MaterialDetail['sections'][number]['entries'][number]['kind']
        return {
          id: entry.id,
          sectionId: entry.sectionId,
          kind,
          payload: toEntryData(kind, entry.payload),
          order: entry.order,
        }
      }),
    }))

    return {
      id: row.id,
      childId: row.childId,
      title: row.title,
      subject: row.subject as MaterialDetail['subject'],
      sourceType: row.sourceType as MaterialDetail['sourceType'],
      status: row.status as MaterialDetail['status'],
      failureCode: row.failureCode ?? undefined,
      files: row.files.map((file) => ({
        id: file.id,
        fileType: file.fileType,
        pageCount: file.pageCount,
        fileUrl: this.storage.signedUrl(file.storageKey, 600),
      })),
      sections,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /** 删除（解析中删除即取消）：级联清板块/条目/向量块，原图一并删。 */
  async delete(childId: string, materialId: string): Promise<void> {
    const row = await this.prisma.material.findFirst({
      where: { id: materialId, childId },
      include: { files: true },
    })
    if (!row) throw new ProblemError(404, 'MATERIAL_NOT_FOUND', '资料不存在或已删除')
    await this.prisma.material.delete({ where: { id: row.id } })
    for (const file of row.files) {
      await this.storage.remove(file.storageKey)
    }
  }

  /** 确认页保存：标题/板块名/条目类型与内容，DRAFT 态可改，CONFIRMED 后拒绝（冻结）。 */
  async updateEntries(
    childId: string,
    materialId: string,
    input: { title?: string; sectionLabels?: Record<string, string>; entryUpdates?: { id: string; kind?: string; payload?: unknown }[]; entryDeletes?: string[] },
  ): Promise<void> {
    const row = await this.prisma.material.findFirst({ where: { id: materialId, childId } })
    if (!row) throw new ProblemError(404, 'MATERIAL_NOT_FOUND', '资料不存在或已删除')
    if (row.status === 'CONFIRMED') throw new ProblemError(409, 'MATERIAL_ALREADY_CONFIRMED', '资料已确认入库，不能再改')
    if (row.status !== 'DRAFT') throw new ProblemError(409, 'MATERIAL_NOT_EDITABLE', '解析完成前不能编辑')

    const validKinds = new Set(['WORD', 'PHRASE', 'SENTENCE', 'POINT', 'PASSAGE'])
    // 修改率埋点（E 步在线指标）：只有实际改动才置位 draftEdited——
    // 前端「照原样保存」不算家长编辑过，这条指标才有「抽取质量」的含义
    let edited = false
    await this.prisma.$transaction(async (tx) => {
      if (input.title !== undefined && input.title.trim() !== '' && input.title.trim() !== row.title) {
        edited = true
        await tx.material.update({ where: { id: materialId }, data: { title: input.title.trim().slice(0, 80) } })
      }
      for (const [sectionId, label] of Object.entries(input.sectionLabels ?? {})) {
        const section = await tx.materialSection.findFirst({ where: { id: sectionId, materialId }, select: { label: true } })
        if (section && section.label !== label.trim()) edited = true
        await tx.materialSection.updateMany({ where: { id: sectionId, materialId }, data: { label: label.trim().slice(0, 60) } })
      }
      for (const update of input.entryUpdates ?? []) {
        const data: { kind?: string; payload?: unknown } = {}
        if (update.kind !== undefined) {
          if (!validKinds.has(update.kind)) throw new ProblemError(400, 'MATERIAL_INVALID_KIND', `未知条目类型 ${update.kind}`)
          const entry = await tx.materialEntry.findFirst({ where: { id: update.id, materialId }, select: { kind: true } })
          if (entry && entry.kind !== update.kind) edited = true
          data.kind = update.kind
        }
        if (update.payload !== undefined) {
          const entry = await tx.materialEntry.findFirst({ where: { id: update.id, materialId }, select: { payload: true } })
          if (entry && JSON.stringify(entry.payload) !== JSON.stringify(update.payload)) edited = true
          data.payload = update.payload
        }
        if (Object.keys(data).length > 0) {
          await tx.materialEntry.updateMany({ where: { id: update.id, materialId }, data: data as never })
        }
      }
      // 删除是真实落库（旧版前端只删本地状态，确认后被删条目会回来，属缺陷）：
      // 只删属于本资料的条目，逐 id 校验存在；删到东西才算家长编辑过
      const deletes = input.entryDeletes ?? []
      if (deletes.length > 0) {
        const existing = await tx.materialEntry.findMany({
          where: { id: { in: deletes }, materialId },
          select: { id: true },
        })
        if (existing.length > 0) {
          edited = true
          await tx.materialEntry.deleteMany({
            where: { id: { in: existing.map((entry) => entry.id) }, materialId },
          })
        }
      }
      if (edited) {
        await tx.material.update({ where: { id: materialId }, data: { draftEdited: true } })
      }
    })
  }

  /** 确认入库：DRAFT → CONFIRMED 冻结；发 material.confirmed（修改率统计源）+ 触发索引。 */
  async confirm(childId: string, materialId: string, traceId: string): Promise<{ confirmed: true }> {
    const row = await this.prisma.material.findFirst({
      where: { id: materialId, childId },
      include: { sections: { include: { _count: { select: { entries: true } } } } },
    })
    if (!row) throw new ProblemError(404, 'MATERIAL_NOT_FOUND', '资料不存在或已删除')
    if (row.status === 'CONFIRMED') throw new ProblemError(409, 'MATERIAL_ALREADY_CONFIRMED', '资料已确认入库，不要重复确认')
    if (row.status !== 'DRAFT') throw new ProblemError(409, 'MATERIAL_NOT_READY_TO_CONFIRM', '解析完成并过目后才能确认')

    const entryCount = row.sections.reduce((sum, section) => sum + section._count.entries, 0)
    await this.prisma.material.update({
      where: { id: materialId },
      data: { status: 'CONFIRMED', confirmedAt: new Date() },
    })
    // 事件在状态落库成功后发（D3：先事务后发布）；confirm 是同步接口，直接 await
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.materialConfirmed,
        actor: { type: 'CHILD', id: childId },
        traceId,
        childId,
        payload: {
          materialId,
          childId,
          sectionCount: row.sections.length,
          entryCount,
          confirmedAt: new Date().toISOString(),
        },
      }),
    )
    // 索引是派生数据：登记失败不影响确认结果，worker 轮询会兜底
    void this.index.kick(materialId)
    return { confirmed: true }
  }
}
