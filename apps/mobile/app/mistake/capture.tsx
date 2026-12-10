/**
 * 直接拍题收录（S5 D4）。
 *
 * 流程：拍照/相册 → 裁剪（默认框即自动裁，同解惑页）→ 上传 → 单题识别 → 可编辑草稿 → 确认收录 → 逐题结果。
 *
 * 纪律：
 * ① 识别只给「题干 + 作答」，不判定对错、不产生 WRONG 结果——这是拍题，不是批改；
 * ② 低置信度或识别为空时必须是可编辑草稿，孩子确认后才收录，绝不自动入库；
 * ③ 收录结果以服务端逐题状态为准，失败要说清原因并给重试。
 *
 * 两个入口共用这一页（AC-006）：错题本里直接拍题，以及小书童对话里「收录这道题到错题本」。
 * 从对话带过来的只多了一步「下载题图」，之后的识别、确认、收录与拍题完全同一条链路——
 * 来源仍如实记 `DIRECT_PHOTO`，不伪造成批改或辅导来源（S5 契约口径）。
 */
import { Image, Switch } from "react-native";
import { useRouter } from "expo-router";
import type { MistakeSubject } from "@learna/contracts";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { Field } from "../../components/ui/Field";
import { Label } from "../../components/ui/Label";
import { Row } from "../../components/ui/Row";
import { Screen } from "../../components/ui/Screen";
import { useTheme } from "../../theme/ThemeProvider";
import { Columns } from "../../components/layout/Columns";
import { Column } from "../../components/layout/Column";
import { describeItemFailure } from "../../lib/use-mistakes";
import { useMistakeCaptureController } from "../../components/mistakes/use-mistake-capture-controller";

/** 低于这个置信度就提示「请自己核对一遍」，但不阻止收录。 */
const LOW_CONFIDENCE = 0.75;

const SUBJECTS: { value: MistakeSubject; label: string }[] = [
  { value: "MATH", label: "数学" },
  { value: "ENGLISH", label: "英语" },
];

export default function Capture() {
  const router = useRouter();
  const { colors } = useTheme();
  const {
    phase, setPhase, error, localUri, setLocalUri, photoId, setPhotoId,
    question, setQuestion, studentAnswer, setStudentAnswer, subject, setSubject,
    confidence, setConfidence, hasDiagram, setHasDiagram, diagramAssessed, collect, busy, collected, pick, submit,
  } = useMistakeCaptureController();
  return (
    <Screen back keyboardAware title="拍一道题收进来" subtitle="错题本 · 直接收录" maxContentWidth={1200}>
      {phase === "idle" && (
        <Card>
          <Label bold size={17}>
            拍清楚一点，剩下的我来整理
          </Label>
          <Label size={12} muted>
            这一版只识别题干和作答，不判断对错；识别不对可以直接改。
          </Label>
          <Button title="拍照" onPress={() => void pick(true)} />
          <Button secondary title="从相册选" onPress={() => void pick(false)} />
        </Card>
      )}

      {busy && (
        <Card>
          {localUri && (
            <Image
              accessibilityLabel="刚拍的照片"
              source={{ uri: localUri }}
              resizeMode="contain"
              style={{ width: "100%", height: 200, borderRadius: 12 }}
            />
          )}
          <Label bold>
            {phase === "uploading" ? "正在上传照片…" : "正在识别题目…"}
          </Label>
          <Label size={12} muted>
            {phase === "uploading"
              ? "网络慢的时候会久一点，别关掉这个页面。"
              : "识别通常几秒就好。"}
          </Label>
        </Card>
      )}

      {phase === "failed" && (
        <Card>
          <Chip amber>没成功</Chip>
          <Label bold size={15}>
            {error || "这张图没能收进来"}
          </Label>
          <Label size={12} muted>
            换一张光线更好、整道题都在画面里的照片试试。
          </Label>
          <Button title="重新拍" onPress={() => setPhase("idle")} />
          {!!error && (
            <Label size={12} muted>
              {error}
            </Label>
          )}
        </Card>
      )}

      {phase === "draft" && photoId && collect.phase === "idle" && (
        <Columns style={{ width: "100%" }}>
        {localUri && (
          <Column>
            <Card>
              <Label bold size={16}>刚拍的照片</Label>
              <Image
                accessibilityLabel="刚拍的照片"
                source={{ uri: localUri }}
                resizeMode="contain"
                style={{ width: "100%", height: 400, borderRadius: 12 }}
              />
            </Card>
          </Column>
        )}
        <Column>
        <Card>
          <Row style={{ justifyContent: "space-between", gap: 8 }}>
            <Label bold size={16}>
              核对一下，再收录
            </Label>
            {confidence !== null && (
              <Label
                size={11}
                muted={confidence >= LOW_CONFIDENCE}
                color={confidence < LOW_CONFIDENCE ? colors.primary : undefined}
              >
                {confidence < LOW_CONFIDENCE ? "识别不太确定，请核对" : "识别完成"}
              </Label>
            )}
          </Row>

          <Label size={12} muted>
            题干
          </Label>
          <Field
            value={question}
            onChangeText={setQuestion}
            placeholder="把题目内容写清楚"
            multiline
          />

          <Label size={12} muted>
            当时的作答（可以不填）
          </Label>
          {/* 作答常有多行（分步计算、作文要点、选项加批注），单行框只能看到最后几个字，所以放开换行 */}
          <Field
            value={studentAnswer}
            onChangeText={setStudentAnswer}
            placeholder="写下你当时的答案"
            multiline
            style={{ minHeight: 88, textAlignVertical: "top" }}
          />

          <Label size={12} muted>
            学科
          </Label>
          <Row style={{ gap: 10 }}>
            {SUBJECTS.map((item) => (
              <Button
                key={item.value}
                compact
                secondary={subject !== item.value}
                title={item.label}
                onPress={() => setSubject(item.value)}
              />
            ))}
            {subject && (
              <Button compact secondary title="清除" onPress={() => setSubject(null)} />
            )}
          </Row>

          <Row style={{ justifyContent: "space-between", gap: 8 }}>
            <Label size={12}>做这题需要看图</Label>
            <Switch
              accessibilityLabel="做这题需要看图"
              value={hasDiagram}
              onValueChange={setHasDiagram}
            />
          </Row>
          {!diagramAssessed && (
            <>
              <Label size={11} muted>
                还没有判断这题是否需要看图。
              </Label>
              <Button compact secondary title="确认不需要看图" onPress={() => setHasDiagram(false)} />
            </>
          )}
          {!question.trim() && (
            <Label size={11} color={colors.primary}>
              题干不能为空。
            </Label>
          )}

          <Button
            title="收进错题本"
            disabled={!question.trim()}
            onPress={() => void submit()}
          />
          <Button
            secondary
            title="重拍"
            onPress={() => {
              setPhotoId(null);
              setLocalUri(null);
              setPhase("idle");
              collect.reset();
            }}
          />
        </Card>
        </Column>
        </Columns>
      )}

      {(collect.phase === "submitting" || collect.phase === "processing") && (
        <Card>
          <Label bold>正在收录…</Label>
          <Label size={12} muted>
            马上就好。
          </Label>
          {!!collect.error && (
            <>
              <Label size={12}>{collect.error}</Label>
              <Button title="重试收录" onPress={collect.retryLast} />
            </>
          )}
        </Card>
      )}

      {collect.phase === "failed" && (
        <Card>
          <Chip amber>没收录成功</Chip>
          <Label bold size={15}>
            {collect.error || "这次没收录成功"}
          </Label>
          <Label size={12} muted>
            题目内容还在，重试不用重新拍照。
          </Label>
          {/* 同一个 requestKey：重试不会产生第二条收录记录 */}
          <Button title="重试收录" onPress={collect.retryLast} />
        </Card>
      )}

      {collect.items.length > 0 && collect.phase !== "failed" && (
        <Card>
          {collect.items.map((item) => {
            const ok = item.status === "COLLECTED";
            const duplicate = item.status === "DUPLICATE";
            return (
              <Row key={item.itemId} style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <Label bold size={15}>
                  {item.status === "PROCESSING"
                    ? "处理中…"
                    : ok
                      ? "已经收进错题本"
                      : duplicate
                        ? "这道题已经在错题本里了"
                        : "这次没有收录"}
                </Label>
                {!ok && !duplicate && item.status !== "PROCESSING" && (
                  <Label size={12} muted>
                    {describeItemFailure(item.errorCode)}
                  </Label>
                )}
                {duplicate && (
                  <Label size={12} muted>
                    同题只保留一条记录，之前的收录还在。
                  </Label>
                )}
              </Row>
            );
          })}
          {!!collect.error && <Label size={12}>{collect.error}</Label>}
          {collected && (
            <>
              <Button title="去看看" onPress={() => router.push("/mistakes")} />
              <Button
                secondary
                title="再拍一道"
                onPress={() => {
                  collect.reset();
                  setPhotoId(null);
                  setLocalUri(null);
                  setQuestion("");
                  setStudentAnswer("");
                  setSubject(null);
                  setConfidence(null);
                  setHasDiagram(false);
                  setPhase("idle");
                }}
              />
            </>
          )}
          {!collected && collect.phase === "done" && (
            <Button
              secondary
              title="再试一次"
              onPress={() => void submit()}
            />
          )}
        </Card>
      )}

      {!!error && phase === "draft" && (
        <Label size={12}>{error}</Label>
      )}
    </Screen>
  );
}
