/** 出题输入组装：回查错题判图状态，未知或缺图不得退化为纯文字。 */
import type { AccountProfileClient } from './account-profile.client'
import type { GenerationInput } from './generation.port'
import type { MistakeSnapshotClient } from './mistake.client'

export interface GenerationAttemptSource {
  childId: string
  mistakeId: string
  mainKnowledgePoint: unknown
  schedule: {
    sourceQuestion: string | null
    sourceStudentAnswer: string | null
    sourceExplanation: string | null
    subject: string
  } | null
}

export async function buildGenerationInput(
  attempt: GenerationAttemptSource,
  snapshots: MistakeSnapshotClient,
  profiles: AccountProfileClient,
): Promise<GenerationInput> {
  const schedule = attempt.schedule
  // 调度快照没有判图状态；每次出题都回查，不能把历史 false 当成已确认无图。
  const snapshot = await snapshots.fetchSnapshot(attempt.childId, attempt.mistakeId)
  if (!snapshot || snapshot.diagramAssessmentStatus !== 'CONFIRMED') {
    throw new Error('REVIEW_DIAGRAM_PENDING')
  }
  let sourceImage: GenerationInput['sourceImage']
  if (snapshot.hasDiagram) {
    if (!snapshot.imageAvailable) {
      throw new Error('REVIEW_DIAGRAM_PENDING')
    }
    sourceImage = (await snapshots.fetchImage(attempt.childId, attempt.mistakeId)) ?? undefined
    if (!sourceImage) {
      throw new Error('REVIEW_DIAGRAM_PENDING')
    }
  }
  return {
    sourceQuestion: schedule?.sourceQuestion ?? snapshot.question ?? null,
    sourceStudentAnswer: schedule?.sourceStudentAnswer ?? snapshot.studentAnswer ?? null,
    sourceExplanation: schedule?.sourceExplanation ?? snapshot.explanation ?? null,
    subject: schedule?.subject ?? snapshot.subject,
    ...(sourceImage ? { sourceImage } : {}),
    knowledgePointPath: knowledgePointPathOf(attempt.mainKnowledgePoint),
    gradeLevel: await profiles.fetchGradeLevel(attempt.childId),
  }
}

/** 知识点沿用调度值拷贝；不认识的结构不造新节点。 */
function knowledgePointPathOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const path = (value as Record<string, unknown>).path
  return typeof path === 'string' && path.length > 0 ? path : null
}
