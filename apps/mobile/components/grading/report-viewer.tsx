/** 批改报告查看器：点框与题号联动，仅显示当前题；调框必须显式进入并确认。 */
import { PracticeCollect } from "./practice-collect";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { Columns } from "../layout/Columns";
import { Column } from "../layout/Column";
import type {
  GradingBox,
  GradingFrameView,
  GradingReportView,
} from "@learna/contracts";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Label } from "../ui/Label";
import { ResultBadge } from "./result-badge";
import { FrameOverlay } from "./frame-overlay";
import { FrameCard, draftOf } from "./frame-card";
import { QuestionStrip } from "./question-strip";

type AppealInput = { note: string; supplementaryImageId: string | null };

export function ReportViewer({
  report,
  selectedId,
  onSelect,
  busy,
  onAdjust,
  onAppeal,
  onReloadImage,
  collectionPanel,
  onRetake,
}: {
  report: GradingReportView;
  selectedId: string | null;
  onSelect: (frameId: string) => void;
  busy: boolean;
  onAdjust: (frame: GradingFrameView, box: GradingBox) => Promise<boolean>;
  onAppeal: (frame: GradingFrameView, input: AppealInput) => void;
  onReloadImage: () => void;
  collectionPanel: ReactNode;
  onRetake: () => void;
}) {
  const [collecting, setCollecting] = useState(false);
  const [adjusting, setAdjusting] = useState<GradingFrameView | null>(null);
  const [draft, setDraft] = useState<GradingBox | null>(null);
  const selected =
    report.frames.find((frame) => frame.frameId === selectedId) ??
    report.frames[0];
  const selectedIndex = report.frames.findIndex(
    (frame) => frame.frameId === selected?.frameId,
  );
  const wrong = report.frames.filter(
    (frame) => frame.result === "WRONG",
  ).length;
  const pending = report.frames.filter(
    (frame) => frame.result === "UNDETERMINED",
  ).length;
  const right = report.frames.filter(
    (frame) => frame.result === "CORRECT",
  ).length;

  async function confirmAdjustment() {
    if (!adjusting || !draft) {
      return;
    }
    if (await onAdjust(adjusting, draft)) {
      setAdjusting(null);
      setDraft(null);
    }
  }

  return (
    <>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <ResultBadge kind="correct" text={`正确 ${right}`} />
      <ResultBadge kind="wrong" text={`需订正 ${wrong}`} />
      {pending > 0 && <ResultBadge kind="pending" text={`待确认 ${pending}`} />}
      {!adjusting && !collecting && (
        <Button secondary title="选题收录" onPress={() => setCollecting(true)} />
      )}
      <Button secondary title="再拍一页" onPress={onRetake} />
    </View>
    <Columns style={{ width: "100%" }}>
      <Column>
      <Card>
        <Label bold size={22}>作业照片</Label>
        {report.possibleMissingQuestions && (
          <Label>这页可能有题目遗漏或内容截断，请对照原图查看。</Label>
        )}
        {report.processedImageUrl ? (
          <FrameOverlay
            imageUrl={report.processedImageUrl}
            frames={report.frames}
            selectedId={selected?.frameId ?? null}
            onSelect={(frameId) => {
              setCollecting(false);
              onSelect(frameId);
            }}
            selectionDisabled={busy || Boolean(adjusting)}
            draft={draft}
            onDraftChange={setDraft}
            onReloadImage={onReloadImage}
          />
        ) : (
          <Label muted>处理图暂不可用，仍可按题号查看内容。</Label>
        )}
      </Card>
      </Column>
      <Column>
      {/* 选题收录往返不能让已输入的申诉说明和照片丢失。 */}
      <Card style={{ display: collecting ? "none" : "flex" }}>
        {adjusting ? (
          <>
            <Label bold size={18}>{`正在调整第 ${selectedIndex + 1} 题的题框`}</Label>
            <QuestionStrip
              frames={report.frames}
              selectedId={selected?.frameId ?? null}
              disabled
              onSelect={onSelect}
            />
            <Label size={12} muted>
              拖动框调整位置，拖右下角改大小；确认后只重检这一题。
            </Label>
            <Button
              title="确认调整"
              disabled={busy}
              onPress={() => void confirmAdjustment()}
            />
            <Button
              secondary
              title="取消"
              disabled={busy}
              onPress={() => {
                setAdjusting(null);
                setDraft(null);
              }}
            />
          </>
        ) : (
          <>
            <Label bold size={18}>逐题结果</Label>
            <Label size={12} muted>点题框或题号，查看这一题。</Label>
            <QuestionStrip
              frames={report.frames}
              selectedId={selected?.frameId ?? null}
              disabled={busy}
              onSelect={onSelect}
            />
            {selected ? (
              <>
                <FrameCard
                  key={`${selected.frameId}:${selected.revision}`}
                  frame={selected}
                  index={selectedIndex}
                  total={report.frames.length}
                  busy={busy}
                  onAdjust={(frame) => {
                    setAdjusting(frame);
                    setDraft(draftOf(frame));
                  }}
                  onAppeal={onAppeal}
                />
                <PracticeCollect key={`${report.reportId}:${selected.frameId}`} frame={selected} report={report} />
              </>
            ) : (
              <Label muted>这一页没有可查看的题目，请换一张完整清楚的照片。</Label>
            )}
          </>
        )}
      </Card>
      {/* 收录请求可能仍在处理，切回报告时保留面板及其轮询状态。 */}
      <View style={{ display: collecting ? "flex" : "none", gap: 12 }}>
        {collectionPanel}
        <Button secondary title="返回报告" onPress={() => setCollecting(false)} />
      </View>
      </Column>
    </Columns>
    </>
  );
}
