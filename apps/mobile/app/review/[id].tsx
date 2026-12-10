/**
 * 复习作答页（S6 D）。
 *
 * 一屏走完「等出题 → 做题 → 提交 → 看判定与讲解」：
 * - 出题/判定都等服务端，界面只说在等什么，绝不显示占位假题；
 * - 标准答案不下发，本地不判对错；
 * - 判不了（照片不清）可换一张再交，不算答错；答错不给「再试一次」（AC-022）。
 *
 * 路由两种来源：`/review/<scheduleId>`（今日计划）与 `/review/practice?mistakeId=`
 * （错题详情的举一反三，不挂调度）。
 */
import { useRouter } from 'expo-router'
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { Field } from "../../components/ui/Field";
import { Label } from "../../components/ui/Label";
import { Row } from "../../components/ui/Row";
import { Screen } from "../../components/ui/Screen";
import { TextAction } from "../../components/ui/TextAction";
import { Columns } from '../../components/layout/Columns'
import { Column } from '../../components/layout/Column'
import { QuestionCard } from '../../components/review/question-card'
import { MathText } from '../../components/math/math-text'
import { ResultCard } from '../../components/review/result-card'
import { PhotoSubmit } from '../../components/review/photo-submit'
import { useReviewAnswerController } from '../../components/review/use-review-answer-controller'

export default function ReviewAnswer() {
  const router = useRouter()
  const {
    practice, session, answer, setAnswer, exit, submitting, attempt, judged,
    progressLabel, nextScheduleId,
  } = useReviewAnswerController()
  return (
    <Screen
      back
      keyboardAware
      maxContentWidth={1200}
      title={practice ? '再练一道' : '今天要复习的题'}
      subtitle={practice ? '同题型新题 · 不计入今日复习进度' : (progressLabel ?? '同题型新题 · 复习')}
    >
      {(session.phase === 'creating' || session.phase === 'generating') && (
        <Card>
          <Chip>正在出题</Chip>
          <Label bold size={15}>
            出一道上一次错的同类题…
          </Label>
          <Label size={12} muted>
            要按你的错题重新生成，通常几秒钟。等一下就好。
          </Label>
          {!!attempt?.sourceQuestion && (
            <MathText size={12} muted text={`原题：${attempt.sourceQuestion}`} />
          )}
        </Card>
      )}

      {attempt && (session.phase === 'ready' || submitting || judged) && (
        <Columns style={{ width: '100%' }}>
          <Column>
            <QuestionCard key={attempt.attemptId} attempt={attempt} hint={session.hint} />
          </Column>
          <Column>
            {session.phase === 'ready' && !submitting && (
              <Card>
                <Label bold size={18}>写下你的答案</Label>
                <Field
                  value={answer}
                  onChangeText={setAnswer}
                  placeholder="把答案写在这里"
                  multiline
                  style={{ minHeight: 110, textAlignVertical: 'top' }}
                />
                {!!session.error && <Label size={12}>{session.error}</Label>}
                <Button
                  title="提交答案"
                  disabled={!answer.trim()}
                  onPress={() => void session.submitText(answer.trim())}
                />
                <Row style={{ gap: 22, flexWrap: 'wrap', alignItems: 'center' }}>
                  <TextAction
                    title={session.askingHint ? '正在想提示…' : session.hint ? '再看一次提示' : '给我一点提示'}
                    disabled={session.askingHint}
                    onPress={() => void session.askHint()}
                  />
                  <PhotoSubmit disabled={false} onPicked={(uri) => void session.submitPhoto(uri)} />
                </Row>
                <Label size={10} muted>
                  也可以写在纸上拍上来；写不完整或拍不清楚时，这次不算对也不算错。
                </Label>
              </Card>
            )}
            {submitting && !judged && (
              <Card>
                <Chip>正在判定</Chip>
                <Label bold size={15}>看看答案对不对…</Label>
                <Label size={12} muted>已经在服务端比对了，稍等。</Label>
              </Card>
            )}
            {judged && (
              <ResultCard
                attempt={attempt}
                isPractice={practice}
                actions={{
                  onNext: nextScheduleId
                    ? () => {
                        setAnswer('')
                        router.replace(`/review/${nextScheduleId}`)
                      }
                    : null,
                  onRetry: session.restart,
                  onExit: exit,
                  onAskTutor: () =>
                    router.push({ pathname: '/tutor', params: { topic: attempt.sourceQuestion ?? '' } }),
                }}
              />
            )}
          </Column>
        </Columns>
      )}

      {session.phase === 'failed' && (
        <Card>
          <Chip amber>没走通</Chip>
          <Label bold size={15}>
            {session.error || '这一步暂时没走通'}
          </Label>
          <Label size={12} muted>
            你的错题和进度都没丢，重来一次就行。
          </Label>
          <Button title="重试" onPress={session.restart} />
          <Button secondary title="回到错题本" onPress={exit} />
        </Card>
      )}
    </Screen>
  )
}
