/**
 * 复习结果卡：三态（明白 / 再练 / 看不清）各自说什么、给什么按钮。
 *
 * 答错刻意不给「再试一次」：拍板是不强制当天做对（AC-022），
 * 反复做到正确会把「复习」变成「惩罚」，也污染正确率样本。
 *
 * 讲解改成对话式入口（S8 D 步）：静态分步讲解换成「让小书童一步步问你」，
 * 先引导后解法的纪律由 tutor 会话保证，本卡只负责把人送过去（AC-022 复验口径）。
 */
import { View } from 'react-native'
import type { ReviewAttemptView } from '@learna/contracts'
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { TextAction } from "../ui/TextAction";
import { MathText } from '../math/math-text'

export interface ResultActions {
  /** 下一题：还有今日计划时不回列表，直接续做 */
  onNext: (() => void) | null
  onExit: () => void
  /** 讲解入口：把这道题交给小书童一步步问（S8 起不再展示静态讲解） */
  onAskTutor: () => void
  /** 判不了时再来一次：重新出一题（同一调度项，服务端不会再计一次进度） */
  onRetry?: () => void
}

export function ResultCard({ attempt, actions, isPractice = false }: { attempt: ReviewAttemptView; actions: ResultActions; isPractice?: boolean }) {
  const result = attempt.result
  const uncertain = result === 'UNDETERMINED'
  const wrong = result === 'WRONG'

  return (
    <Card>
      <Chip amber={wrong || uncertain}>{uncertain ? '看不清楚' : wrong ? '再练一次就好' : '想明白啦'}</Chip>
      <Label size={23} bold>
        {uncertain ? '这张照片我看不清' : wrong ? '已经练过了，慢慢来。' : '想明白啦！'}
      </Label>

      {uncertain ? (
        <View style={{ gap: 4 }}>
          <Label size={14}>
            可能是照片不清楚，或者答案没写完。换一张清楚的，或者直接用文字写答案。
          </Label>
          <Label size={11} muted>
            {isPractice ? '这次不算对也不算错，可以换一种方式再试。' : '这次不算对也不算错，题目还留在今天的复习里。'}
          </Label>
        </View>
      ) : (
        <>
          {wrong && attempt.questionDiagram && attempt.explanation && (
            <View style={{ gap: 4 }}>
              <Label size={12} bold>解题讲解</Label>
              <MathText text={attempt.explanation} />
            </View>
          )}
          <View style={{ gap: 4 }}>
            <Label size={12} bold>
              这道题怎么做出来的
            </Label>
            <Label size={13}>
              让小书童一步步问你：先说说你想到哪儿了，卡住再一起看解法。
            </Label>
            <TextAction title="问问小书童这道题" onPress={actions.onAskTutor} />
          </View>
          <Label size={11} muted>
            {isPractice
              ? '这次独立练习不影响复习进度。'
              : wrong ? '已复习、尚未掌握。不用今天反复做到正确，过几天会再遇到它。' : '已记录本次复习。'}
          </Label>
        </>
      )}

      <View style={{ gap: 8 }}>
        {uncertain && actions.onRetry && <Button title="再来一次" onPress={actions.onRetry} />}
        {!uncertain && actions.onNext && <Button title="下一题" onPress={actions.onNext} />}
        <Button secondary title="回到错题本" onPress={actions.onExit} />
      </View>
    </Card>
  )
}
