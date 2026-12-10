/**
 * 检查页：首屏是真实历史报告，拍一页就进真实批改流程。
 * 状态全部来自服务端（处理中/完成/失败）；报告完成后由用户逐题选择是否收进错题本。
 */
import { useState } from "react";
import { useRouter } from "expo-router";
import { Image, View } from "react-native";
import { Columns } from "../components/layout/Columns";
import { Column } from "../components/layout/Column";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Chip } from "../components/ui/Chip";
import { Icon } from "../components/ui/Icon";
import { Label } from "../components/ui/Label";
import { Screen } from "../components/ui/Screen";
import { useTheme } from "../theme/ThemeProvider";
import { useFormFactor } from "../theme/FormFactorProvider";
import { ReportViewer } from "../components/grading/report-viewer";
import { CollectPanel } from "../components/grading/collect-panel";
import { GradingHistory } from "../components/grading/grading-history";
import { GpuPreviewPanel } from "../components/grading/gpu-preview-panel";
import { useCheckController } from "../components/grading/use-check-controller";

export default function Check() {
  const router = useRouter();
  const { colors } = useTheme();
  const formFactor = useFormFactor();
  const { child, params, grading, localError, busy, photoUri, pick, openReport, confirmAdjust, submitAppeal } = useCheckController();
  const [selection, setSelection] = useState<{
    scope: string;
    frameId: string;
  } | null>(null);

  const report = grading.report;
  const previewUri = photoUri ?? report?.processedImageUrl ?? report?.originalImageUrl ?? null;
  const showingReport = grading.phase === "done" && report !== null;
  const subtitle = showingReport
    ? `${report.subject === "MATH" ? "数学" : report.subject === "ENGLISH" ? "英语" : "学科未识别"} · ${new Date(report.createdAt).toLocaleString("zh-CN")}`
    : grading.phase === "uploading" || grading.phase === "processing"
      ? "这一页正在处理"
      : grading.phase === "failed"
        ? "这一页没能批改"
        : "拍一页，得到一份批改报告";
  return (
    <Screen back keyboardAware title={showingReport ? "批改报告" : "检查作业"} subtitle={subtitle} maxContentWidth={1200}>
      {grading.phase === "idle" && (
        <>
          <Columns style={{ width: "100%" }}>
            <Column>
              <Card style={{ alignItems: "center" }}>
                <View style={{ width: 88, height: 88, borderRadius: 24, backgroundColor: colors.primaryContainer, alignItems: "center", justifyContent: "center" }}>
                  <Icon name="camera-outline" color={colors.primary} size={40} />
                </View>
                <Label bold size={22}>拍一页作业</Label>
                <Label muted style={{ textAlign: "center" }}>
                  一次一页，拍完整再提交。整页放进画面，字迹清楚，边角别切掉。数学还是英语由批改时自动判断，不用选。
                </Label>
                <View style={{ width: "100%", gap: 12, flexDirection: formFactor === "expanded" ? "row" : "column" }}>
                  <View style={formFactor === "expanded" ? { flex: 1 } : undefined}>
                    <Button
                      title="拍一页作业"
                      icon="camera-outline"
                      onPress={() => void pick(true)}
                    />
                  </View>
                  <View style={formFactor === "expanded" ? { flex: 1 } : undefined}>
                    <Button
                      secondary
                      title="从相册选择"
                      onPress={() => void pick(false)}
                    />
                  </View>
                </View>
              </Card>
              {process.env.EXPO_PUBLIC_GPU_PREVIEW_ENABLED === "true" && !!child.id && (
                <GpuPreviewPanel key={child.id} childId={child.id} taskId={params.taskId ?? null}
                  onOpenReport={openReport} />
              )}
            </Column>
            <Column>
              <Card>
              <GradingHistory
                items={grading.history}
                loading={grading.historyLoading}
                hasMore={grading.hasMore}
                onOpen={openReport}
                onLoadMore={() => void grading.loadMore()}
                onReloadImages={() => void grading.loadHistory()}
              />
              </Card>
            </Column>
          </Columns>
        </>
      )}

      {(grading.phase === "uploading" || grading.phase === "processing") && (
        <Columns style={{ width: "100%" }}>
        {previewUri && (
          <Column>
            <Card>
              <Image
                source={{ uri: previewUri }}
                resizeMode="contain"
                accessibilityLabel="正在处理的作业照片"
                style={{ width: "100%", height: 400 }}
              />
            </Card>
          </Column>
        )}
        <Column>
        <Card>
          <Chip amber>处理中</Chip>
          <Label bold size={20}>
            {grading.phase === "uploading"
              ? "正在上传这一页"
              : "正在批改这一页"}
          </Label>
          <Label muted>
            {grading.phase === "uploading"
              ? "照片正在传，别退出，很快就好。"
              : "要矫正、切题、逐题判题，通常十几秒。可以留在这里等。"}
          </Label>
          {!!report && (
            <Label muted>{`当前进度：${report.frames.length} 题已识别`}</Label>
          )}
          <Button
            secondary
            title="先回今日任务"
            onPress={() => grading.reset()}
          />
        </Card>
        </Column>
        </Columns>
      )}

      {grading.phase === "failed" && (
        <Columns style={{ width: "100%" }}>
        {previewUri && (
          <Column>
            <Card>
              <Image
                source={{ uri: previewUri }}
                resizeMode="contain"
                accessibilityLabel="未能处理的作业照片"
                style={{ width: "100%", height: 400, opacity: 0.6 }}
              />
            </Card>
          </Column>
        )}
        <Column>
        <Card>
          <Chip amber>没成功</Chip>
          <Label bold size={20}>
            {grading.error || "这次没批改成功"}
          </Label>
          <Label muted>换一张更清楚的照片，或稍后重试。</Label>
          {report && <Button title="重试这一页" onPress={() => void grading.retry()} />}
          <Button secondary title="重新拍" onPress={() => grading.reset()} />
        </Card>
        </Column>
        </Columns>
      )}

      {grading.phase === "done" && report && (
        <>
          <ReportViewer
            key={`${child.id}:${report.reportId}`}
            report={report}
            selectedId={
              selection?.scope === `${child.id}:${report.reportId}`
                ? selection.frameId
                : null
            }
            onSelect={(frameId) =>
              setSelection({ scope: `${child.id}:${report.reportId}`, frameId })
            }
            busy={busy}
            onAdjust={confirmAdjust}
            onAppeal={(frame, input) => void submitAppeal(frame, input)}
            onReloadImage={() => void grading.reload()}
            onRetake={() => grading.reset()}
            collectionPanel={
              <CollectPanel
                key={`collect:${child.id}:${report.reportId}`}
                childId={child.id}
                report={report}
                onOpenMistakes={() => router.push("/mistakes")}
              />
            }
          />
        </>
      )}

      {!!(localError || (grading.error && grading.phase !== "failed")) && (
        <Label>{localError || grading.error}</Label>
      )}
    </Screen>
  );
}
