/**
 * 复习题面卡：题干 + 原题对照 + 提示。
 *
 * 题干必须走 MathText：题库里的题带 $...$ 行内公式（去括号、应用题都是），
 * 用普通 Label 会把美元符号原样显示出来。
 * 「对照原题」默认收起——孩子做题时先别看到原答案。
 */
import { useState } from 'react'
import { View } from 'react-native'
import type { ReviewAttemptView } from '@learna/contracts'
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { TextAction } from "../ui/TextAction";
import { MathText } from '../math/math-text'
import { QuestionDiagram } from './question-diagram'

const SUBJECT_LABEL: Record<string, string> = { MATH: '数学', CHINESE: '语文', ENGLISH: '英语', UNKNOWN: '待分类' }

export function QuestionCard({ attempt, hint }: { attempt: ReviewAttemptView; hint: string | null }) {
  const [showSource, setShowSource] = useState(false)
  const point = attempt.mainKnowledgePoint
  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <Chip>{SUBJECT_LABEL[point?.subject ?? 'UNKNOWN']}</Chip>
        {!!point?.label && <Chip>{point.label}</Chip>}
      </View>
      {attempt.questionDiagram && <QuestionDiagram diagram={attempt.questionDiagram} />}
      <MathText bold text={attempt.question ?? ''} />
      {hint && (
        <View style={{ gap: 3 }}>
          <Label size={13} bold>
            一点提示
          </Label>
          <MathText text={hint} />
          <Label size={10} muted>
            看过提示的这次练习，不计入近期正确率。
          </Label>
        </View>
      )}
      {!!attempt.sourceQuestion && (
        <View style={{ gap: 4 }}>
          <TextAction
            title={showSource ? '收起原题' : '对照原题'}
            onPress={() => setShowSource((visible) => !visible)}
          />
          {showSource && <MathText muted text={attempt.sourceQuestion} />}
        </View>
      )}
    </Card>
  )
}
