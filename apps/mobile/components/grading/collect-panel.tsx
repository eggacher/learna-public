/**
 * 报告里的「选择收录」面板（S5 D）。
 *
 * 纪律：
 * ① 错题只按 S4 的 canCollect 选择；做对的题须带主动复习原因，最终资格仍由服务端校验；
 * ② 提交后展示逐题结果：COLLECTED / DUPLICATE / REJECTED / FAILED 必须分开说，
 *    不能把「同题已存在」说成失败，也不能把失败悄悄藏起来；
 * ③ 失败项可单独重试，已收录的不重复提交。
 */
import { useMemo, useState } from "react";
import type {
  GradingFrameView,
  GradingReportView,
  MistakeCollectionItemRequest,
  MistakeCollectionReason,
} from "@learna/contracts";
import { Pressable, View } from "react-native";
import { MathText } from "../math/math-text";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { useTheme } from "../../theme/ThemeProvider";
import { useCollect, describeItemFailure } from "../../lib/use-mistakes";
import { RESULT_LABEL } from "./frame-card";
import { PracticeCollectOption } from "./practice-collect-option";

export function CollectPanel({
  childId,
  report,
  onOpenMistakes,
}: {
  childId: string;
  report: GradingReportView;
  onOpenMistakes: () => void;
}) {
  const { colors } = useTheme();
  const collect = useCollect(childId);
  const collectable = useMemo(
    () => report.frames.filter((frame) => frame.canCollect),
    [report.frames],
  );
  const practiceable = useMemo(
    () => report.frames.filter((frame) => frame.result === "CORRECT" && frame.appealStatus !== "APPEALING" && frame.appealStatus !== "UNDETERMINED"),
    [report.frames],
  );
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(collectable.map((frame) => frame.frameId)),
  );
  const [practiceReasons, setPracticeReasons] = useState<Record<string, MistakeCollectionReason>>({});

  // 报告更新（重新批改/调整题框）后，选择必须回到新报告的默认值，
  // 否则会拿旧 frameId 去收录。
  const [scope, setScope] = useState(report.reportId);
  if (scope !== report.reportId) {
    setScope(report.reportId);
    setSelected(new Set(report.frames.filter((frame) => frame.canCollect).map((frame) => frame.frameId)));
    setPracticeReasons({});
  }

  const frameById = useMemo(
    () => new Map(report.frames.map((frame) => [frame.frameId, frame])),
    [report.frames],
  );

  if (collectable.length === 0 && practiceable.length === 0) {
    return (
      <Card>
        <Chip>错题本</Chip>
        <Label bold size={18}>
          这次没有待收录的错题
        </Label>
        <Label muted>已订正或想再巩固的题，可以在题卡点击「加入复习」。</Label>
      </Card>
    );
  }

  const busy = collect.phase === "submitting" || collect.phase === "processing";

  function toggle(frameId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(frameId)) next.delete(frameId);
      else next.add(frameId);
      return next;
    });
  }

  function requestsOf(frameIds: string[]): MistakeCollectionItemRequest[] {
    return frameIds
      .map((frameId) => frameById.get(frameId))
      .filter((frame): frame is GradingFrameView => Boolean(frame))
      .map((frame, index) => ({
        clientItemId: `${report.reportId}:${frame.frameId}:${index}`,
        ...(frame.result === "CORRECT" ? { collectionReason: practiceReasons[frame.frameId] ?? "CORRECTED" } : {}),
        source: {
          type: "GRADING_REPORT",
          reportId: report.reportId,
          frameId: frame.frameId,
          // 客户端看到的版本；服务端不一致会返回逐题冲突而不是自动收录新版本
          expectedRevision: frame.revision,
        },
      }));
  }

  const failedItemIds = collect.items
    .filter((item) => item.status === "FAILED" || item.status === "REJECTED")
    .map((item) => item.clientItemId);

  // 已存在的题不是本次新增，逐题显示重复但不计入「这次进入」。
  const collectedCount = collect.items.filter(
    (item) => item.status === "COLLECTED",
  ).length;

  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <Label bold size={18}>
          选择要收进错题本的题
        </Label>
        <Label size={11} muted>
          已选择 {selected.size} 题
        </Label>
      </Row>

      {collect.phase === "idle" && (
        <>
          <Label size={12} muted>
            只收录你勾选的题。收录后可以在错题本里复习。
          </Label>
          {collectable.length > 0 && <Label bold size={13}>需订正 · 默认选上</Label>}
          {collectable.map((frame) => {
            const checked = selected.has(frame.frameId);
            const index = report.frames.findIndex((item) => item.frameId === frame.frameId) + 1;
            return (
              <Pressable
                key={frame.frameId}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                accessibilityLabel={`第 ${index} 题：${checked ? "已选择" : "未选择"}`}
                onPress={() => toggle(frame.frameId)}
                style={{
                  minHeight: 44,
                  flexDirection: "row",
                  alignItems: "flex-start",
                  gap: 10,
                  padding: 12,
                  borderWidth: 1,
                  borderColor: checked ? colors.primary : colors.outlineVariant,
                  borderRadius: 14,
                  backgroundColor: checked ? colors.primaryContainer : colors.surfaceContainerLowest,
                }}
              >
                <Label size={15} color={checked ? colors.primary : undefined} muted={!checked}>
                  {checked ? "☑" : "☐"}
                </Label>
                {/* 题干走 MathText：识别源文带 $...$ 行内公式，裸显会漏 $。
                    外层 View flex:1 负责撑宽（WebView 自身不带 width），
                    WebView pointerEvents="none" 保证整行点击勾选 */}
                <View style={{ flex: 1, gap: 4 }}>
                  <Row style={{ gap: 8 }}>
                    <Label bold size={14}>{`第 ${index} 题`}</Label>
                    <Chip>{RESULT_LABEL[frame.result] ?? frame.result}</Chip>
                  </Row>
                  <MathText size={13} text={frame.question || "（这题没识别出题干）"} />
                </View>
              </Pressable>
            );
          })}
          {practiceable.length > 0 && <Label bold size={13}>做对了，但想再练练（可选，加入复习）</Label>}
          {practiceable.map((frame) => (
            <PracticeCollectOption
              key={frame.frameId}
              frame={frame}
              index={report.frames.findIndex((item) => item.frameId === frame.frameId) + 1}
              checked={selected.has(frame.frameId)}
              reason={practiceReasons[frame.frameId] ?? "CORRECTED"}
              onToggle={() => toggle(frame.frameId)}
              onChangeReason={(reason) => setPracticeReasons((current) => ({ ...current, [frame.frameId]: reason }))}
            />
          ))}
          <Button
            title={selected.size ? `收进错题本（${selected.size}）` : "先选择要收录的题"}
            disabled={selected.size === 0}
            onPress={() => void collect.submit(requestsOf([...selected]))}
          />
        </>
      )}

      {busy && (
        <>
          <Label bold>正在收录…</Label>
          <Label muted size={12}>
            逐题处理，结果出来一道显示一道。中途退出不会丢，回错题本就能看到。
          </Label>
        </>
      )}

      {!!collect.error && (
        <>
          <Label size={12}>{collect.error}</Label>
          {(collect.phase === "failed" || collect.phase === "processing") && (
            <Button secondary title="重试收录" onPress={collect.retryLast} />
          )}
        </>
      )}

      {collect.items.length > 0 && (
        <>
          {collect.items.map((item) => {
            const frame = frameById.get(item.clientItemId.split(":")[1] ?? "");
            const index = frame
              ? report.frames.findIndex((entry) => entry.frameId === frame.frameId) + 1
              : null;
            const ok = item.status === "COLLECTED";
            const duplicate = item.status === "DUPLICATE";
            return (
              <Row
                key={item.itemId}
                style={{
                  flexDirection: "column",
                  alignItems: "stretch",
                  gap: 3,
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.outlineVariant,
                }}
              >
                <Row style={{ justifyContent: "space-between", gap: 8 }}>
                  <Label size={13} bold>
                    {index ? `第 ${index} 题` : "这道题"}
                  </Label>
                  <Label
                    size={11}
                    color={ok || duplicate ? colors.primary : undefined}
                    muted={!ok && !duplicate}
                  >
                    {item.status === "PROCESSING"
                      ? "处理中…"
                      : ok
                        ? "已收录"
                        : duplicate
                          ? "同题已在错题本"
                          : item.status === "REJECTED"
                            ? "未收录"
                            : "没成功"}
                  </Label>
                </Row>
                {!ok && !duplicate && item.status !== "PROCESSING" && (
                  <Label size={11} muted>
                    {describeItemFailure(item.errorCode)}
                  </Label>
                )}
              </Row>
            );
          })}
          {collect.phase === "done" && (
            <Button secondary title="去错题本看看" onPress={onOpenMistakes} />
          )}
          {failedItemIds.length > 0 && collect.phase === "done" && (
            <Button
              secondary
              title={`重试没成功的 ${failedItemIds.length} 道`}
              onPress={() => {
                const retryIds = failedItemIds
                  .map((clientItemId) => clientItemId.split(":")[1] ?? "")
                  .filter(Boolean);
                void collect.retryFailed(requestsOf(retryIds));
              }}
            />
          )}
        </>
      )}

      {collect.phase === "done" && collect.items.length > 0 && !collect.error && (
        <Label size={11} muted>
          {`这次共 ${collectedCount} 道进入错题本。收录的题会从第二天开始安排复习。`}
        </Label>
      )}
    </Card>
  );
}
