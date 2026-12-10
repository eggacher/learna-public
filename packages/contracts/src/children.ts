export type GradeLevel = 'GRADE_3' | 'GRADE_4' | 'GRADE_5' | 'GRADE_6' | 'GRADE_7' | 'GRADE_8' | 'GRADE_9'
export interface CreateChildRequest {
  nickname: string
  gradeLevel: GradeLevel
  avatarUrl?: string | null
  textbookMath?: string | null
  textbookEnglish?: string | null
}
export type UpdateChildRequest = Partial<CreateChildRequest>
export interface ChildProfile extends CreateChildRequest {
  childId: string
  reviewLimit: number
  pendingReviewLimit: number | null
  pendingEffectiveFrom: string | null
}
export interface SetReviewLimitRequest { value: number }
