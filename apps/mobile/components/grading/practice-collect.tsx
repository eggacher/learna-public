/** 主动巩固收录：当前答对不妨碍确认曾做错，原因随真实收录请求保存。 */
import { useState } from "react";
import { Modal, Pressable, View } from "react-native";
import type { GradingFrameView, GradingReportView, MistakeCollectionReason } from "@learna/contracts";
import { useCollect } from "../../lib/use-mistakes";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Label } from "../ui/Label";
import { PRACTICE_REASONS } from "./collection-reasons";
export function PracticeCollect({ frame, report }: { frame: GradingFrameView; report: GradingReportView }) {
  const collection = useCollect(report.childId);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<MistakeCollectionReason>("CORRECTED");
  const busy = collection.phase === "submitting" || collection.phase === "processing";
  const saved = collection.items.some((item) => item.status === "COLLECTED" || item.status === "DUPLICATE");
  if ((frame.result !== "CORRECT" && frame.result !== "WRONG") || frame.appealStatus === "APPEALING" || frame.appealStatus === "UNDETERMINED") {
    return null;
  }
  return <>
    <Button secondary title={saved ? "✓ 已加入" : busy ? "正在加入…" : "加入复习"}
      disabled={saved || busy} onPress={() => setOpen(true)} />
    {collection.error && <Label>{collection.error}</Label>}
    {collection.error && (collection.phase === "failed" || collection.phase === "processing") && (
      <Button secondary title="重试加入复习" onPress={collection.retryLast} />
    )}
    {collection.phase === "done" && !saved && <Label muted>这次没有收录成功，请重新确认后重试。</Label>}
    <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" }}>
        <Card>
          <Label bold size={21}>为什么想复习这道题？</Label>
          <Label muted>收录原因不会改变本次批改结果。</Label>
          {PRACTICE_REASONS.map((option) => <Pressable key={option.value} accessibilityRole="radio"
            accessibilityState={{ checked: reason === option.value }} onPress={() => setReason(option.value)}
            style={{ paddingVertical: 14 }}>
            <Label>{reason === option.value ? "◉" : "○"}　{option.label}</Label>
          </Pressable>)}
          <Button title="确认加入" disabled={busy} onPress={() => {
            setOpen(false);
            void collection.submit([{ clientItemId: `${report.reportId}:${frame.frameId}:practice`, collectionReason: reason,
              source: { type: "GRADING_REPORT", reportId: report.reportId, frameId: frame.frameId, expectedRevision: frame.revision } }]);
          }} />
          <Button secondary title="取消" onPress={() => setOpen(false)} />
        </Card>
      </View>
    </Modal>
  </>;
}
