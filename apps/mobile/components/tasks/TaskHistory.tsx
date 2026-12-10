/** 专注记录摘要、每日切换与分页入口。 */
import React from "react";
import { Pressable } from "react-native";
import { formatFocusDuration } from "../../lib/format-focus-duration";
import type { useTaskDetail } from "../../lib/use-task-detail";
import type { Task } from "../../store/StudyProvider";
import { useTheme } from "../../theme/ThemeProvider";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";

export function TaskHistory({
  task,
  controller,
}: {
  task: Task;
  controller: ReturnType<typeof useTaskDetail>;
}) {
  const { colors } = useTheme();
  const {
    history,
    effectiveHistoryDate,
    today,
    totalFocusSeconds,
    showHistory,
    setShowHistory,
    changeHistoryDate,
    loadMoreHistory,
  } = controller;
  return (
    <>
      <Label muted size={13}>
        {history
          ? `${task.daily ? (effectiveHistoryDate === today ? "今天" : effectiveHistoryDate) : "累计"}专注 ${formatFocusDuration(totalFocusSeconds)} · 共 ${history.sessionCount} 轮`
          : "正在读取专注记录…"}
      </Label>
      <Pressable
        accessibilityRole="button"
        onPress={() => setShowHistory(!showHistory)}
      >
        <Label color={colors.primary}>
          {showHistory ? "收起专注记录" : "查看专注记录"}
        </Label>
      </Pressable>
      {showHistory && task.daily && (
        <Row style={{ gap: 16 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => changeHistoryDate(-1)}
          >
            <Label color={colors.primary}>前一天</Label>
          </Pressable>
          <Label>{effectiveHistoryDate}</Label>
          <Pressable
            accessibilityRole="button"
            disabled={effectiveHistoryDate === today}
            onPress={() => changeHistoryDate(1)}
          >
            <Label color={colors.primary}>后一天</Label>
          </Pressable>
        </Row>
      )}
      {showHistory &&
        history?.items.map((item) => (
          <Label key={item.sessionId} size={12}>
            {new Date(item.startedAt).toLocaleString()} —{" "}
            {item.finishedAt
              ? new Date(item.finishedAt).toLocaleString()
              : "进行中"}{" "}
            · 专注 {formatFocusDuration(item.focusDurationSec)}
          </Label>
        ))}
      {showHistory && history && history.items.length === 0 && (
        <Label muted size={12}>
          还没有专注记录，完成一次专注后会出现在这里。
        </Label>
      )}
      {showHistory && history?.nextCursor && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void loadMoreHistory()}
        >
          <Label color={colors.primary}>加载更多</Label>
        </Pressable>
      )}
    </>
  );
}
