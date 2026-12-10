/** 今日复习入口：页面聚焦时刷新服务端复习计划。 */
import { useCallback } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import { colors } from "../../theme/tokens";
import { useTodayReview } from "../../lib/use-review";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { SUBJECT_LABEL } from "./mistakes-constants";

/**
 * 今日复习入口：只读 review 服务的计划。
 *
 * 切回本页时重新拉一次——刚做完的题要立刻在「已完成 N」里体现，
 * 不能靠孩子手动下拉才发现数字没变。
 */
export function TodayReviewBlock({
  childId,
  onStart,
}: {
  childId: string;
  onStart: (scheduleId: string) => void;
}) {
  const today = useTodayReview(childId);

  // 页面复用时刷新（expo-router 的 tab 切回不会重建组件，看不到刚做完的题）
  const refreshToday = today.refresh;
  useFocusEffect(
    useCallback(() => {
      refreshToday();
    }, [refreshToday]),
  );

  const remaining = today.view
    ? today.view.items.filter((item) => !item.completedToday)
    : [];
  const first = remaining[0];

  return (
    <View
      accessibilityLabel="今日复习"
      style={{
        padding: 13,
        gap: 6,
        borderRadius: 20,
        backgroundColor: colors.ink,
      }}
    >
      <Label size={10} bold color={colors.card} style={{ letterSpacing: 0.8 }}>
        今日复习
      </Label>

      {!childId && (
        <Label size={13} bold color={colors.card}>
          先建孩子档案，才有复习计划。
        </Label>
      )}

      {!!childId && today.phase !== "ready" && today.phase !== "failed" && (
        <Label size={13} bold color={colors.card}>
          正在读今天的复习…
        </Label>
      )}

      {!!childId && today.phase === "failed" && (
        <>
          <Label size={13} bold color={colors.card}>
            没读到今天的复习
          </Label>
          <Label size={10} color={colors.card} style={{ opacity: 0.72 }}>
            {today.error || "网络或服务暂时不通，错题和进度都没丢。"}
          </Label>
          <Button title="重试" onPress={today.refresh} />
        </>
      )}

      {today.phase === "ready" && today.view && today.view.items.length === 0 && (
        <>
          <Label size={15} bold color={colors.card}>
            今天没有要复习的题
          </Label>
          <Label size={10} color={colors.card} style={{ opacity: 0.72 }}>
            收录的题会从第二天开始安排复习，隔得越久练得越少。
          </Label>
        </>
      )}

      {today.phase === "ready" && !!today.view && today.view.items.length > 0 && (
        <>
          <Label size={15} bold color={colors.card}>
            {remaining.length > 0
              ? `今日复习 · 还有 ${remaining.length} 道`
              : "今天的复习都做完了"}
          </Label>
          <Label size={10} color={colors.card} style={{ opacity: 0.72 }}>
            已完成 {today.view.doneCount} / {today.view.items.length} 道 · 每天最多 {today.view.limit} 道
          </Label>
          {/* 做完的也留着并打勾：孩子要能看到「今天还剩哪些」，而不是列表突然变短 */}
          {today.view.items.slice(0, 4).map((item) => (
            <Label key={item.scheduleId} size={11} color={colors.card} style={{ opacity: item.completedToday ? 1 : 0.72 }}>
              {item.completedToday ? "✓ " : "· "}
              {SUBJECT_LABEL[item.subject] ?? "待分类"}
              {item.knowledgePoint ? ` · ${item.knowledgePoint.label}` : " · 分类中"}
            </Label>
          ))}
          {today.view.items.length > 4 && (
            <Label size={10} color={colors.card} style={{ opacity: 0.72 }}>
              还有 {today.view.items.length - 4} 道，做完这些再说
            </Label>
          )}
          {!!first && (
            <Button title="开始复习" onPress={() => onStart(first.scheduleId)} />
          )}
        </>
      )}
    </View>
  );
}
