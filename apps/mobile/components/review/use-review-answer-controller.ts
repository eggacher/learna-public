/** 复习作答控制器：组合计划、作答状态和页面进度。 */
import { useState } from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useReviewAttempt, useTodayReview, type ReviewSource } from '../../lib/use-review'
import { useStudy } from '../../store/StudyProvider'

export function useReviewAnswerController() {
  const { id, mistakeId } = useLocalSearchParams<{ id: string; mistakeId?: string }>()
  const router = useRouter()
  const { child } = useStudy()
  const practice = id === 'practice'
  const source: ReviewSource | null = practice
    ? mistakeId
      ? { kind: 'practice', mistakeId }
      : null
    : id
      ? { kind: 'schedule', scheduleId: id }
      : null

  const session = useReviewAttempt(child.id, source)
  const today = useTodayReview(practice ? '' : child.id)
  const [answer, setAnswer] = useState('')

  const exit = () => router.dismissTo('/(tabs)/mistakes')

  const submitting = session.submitting || session.phase === 'submitting'
  const attempt = session.attempt
  const judged = session.phase === 'judged' && !!attempt?.result

  // 今日计划的位置：孩子点了「还有 3 道」进来，只看到一道题会以为漏了
  const plannedItems = today.view?.items ?? []
  const position = plannedItems.findIndex((item) => item.scheduleId === id)
  const progressLabel =
    !practice && position >= 0 ? `今日复习 · 第 ${position + 1} / ${plannedItems.length} 道` : null
  // 按计划顺序取下一道：本页的计划是进页时拉的，用「第一个未完成」会绕回已做过的那道
  const nextScheduleId = practice ? null : (plannedItems[position + 1]?.scheduleId ?? null)

  return {
    practice, session, answer, setAnswer, exit, submitting, attempt, judged,
    progressLabel, nextScheduleId,
  }
}
