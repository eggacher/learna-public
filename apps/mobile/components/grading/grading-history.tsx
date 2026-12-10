/** 批改历史分页列表：只负责展示和打开报告，不混入当前题目选中状态。 */
import { useState } from "react";
import { Image, View } from "react-native";
import type { GradingSubject } from "@learna/contracts";
import type { GradingHistoryItem } from "../../lib/use-grading";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { RESULT_LABEL } from "./frame-card";

/** 学科由模型识别，这里只负责把结果翻译成中文。 */
const SUBJECT_LABEL: Record<GradingSubject, string> = {
  MATH: "数学",
  ENGLISH: "英语",
};

const subjectLabel = (subject: GradingSubject | null): string =>
  subject ? SUBJECT_LABEL[subject] : "识别中";

export function GradingHistory({
  items,
  loading,
  hasMore,
  onOpen,
  onLoadMore,
  onReloadImages,
}: {
  items: GradingHistoryItem[];
  loading: boolean;
  hasMore: boolean;
  onOpen: (reportId: string) => void;
  onLoadMore: () => void;
  onReloadImages: () => void;
}) {
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  return (
    <>
      <Label bold size={18}>
        检查过的作业
      </Label>
      {items.length === 0 && !loading && (
        <Label muted>还没有报告。检查完一页，这里会出现记录。</Label>
      )}
      {items.map((item) => (
        <Card key={item.reportId}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
            <Image
              source={{ uri: item.thumbnailUrl }}
              style={{ width: 72, height: 88, borderRadius: 10 }}
              resizeMode="cover"
              onError={() => setFailedUrls((current) => current.includes(item.thumbnailUrl)
                ? current
                : [...current, item.thumbnailUrl])}
            />
            <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
              <Chip amber={item.status !== "COMPLETED"}>
                {`${subjectLabel(item.subject)} · ${statusText(item.status)}`}
              </Chip>
              <Label size={12} muted>
                {`${new Date(item.createdAt).toLocaleString("zh-CN")} · ${item.frameCount} 题 · 需订正 ${item.wrongCount} · 待确认 ${item.undeterminedCount}`}
              </Label>
              <Button
                secondary
                title="看这份报告"
                onPress={() => onOpen(item.reportId)}
              />
            </View>
          </View>
          {failedUrls.includes(item.thumbnailUrl) && (
            <Button secondary title="刷新历史图片" disabled={loading} onPress={onReloadImages} />
          )}
        </Card>
      ))}
      {hasMore && (
        <Button
          secondary
          title={loading ? "加载中…" : "看更早的报告"}
          disabled={loading}
          onPress={onLoadMore}
        />
      )}
    </>
  );
}

function statusText(status: string): string {
  if (status === "COMPLETED") {
    return "已完成";
  }
  if (status === "PENDING_CONFIRM") {
    // 历史里的待确认页引导回检查页核对题框，不算失败也不占错题。
    return "待确认";
  }
  if (status === "FAILED") {
    return "没成功";
  }
  return RESULT_LABEL.PENDING;
}
