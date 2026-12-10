/** 任务详情内容：展示专注计时、时长和历史记录。 */
import React from "react";
import { View } from "react-native";
import { formatFocusDuration } from "../../lib/format-focus-duration";
import type { useTaskDetail } from "../../lib/use-task-detail";
import { isDone, type Task } from "../../store/StudyProvider";
import { useTheme } from "../../theme/ThemeProvider";
import { BookMark } from "../ui/BookMark";
import { IconButton } from "../ui/IconButton";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { TaskHistory } from "./TaskHistory";
import { TaskSummary } from "./TaskSummary";

const PHASE_LABEL = {
  idle: "准备开始",
  starting: "正在开始…",
  running: "专注中",
  paused: "已暂停",
  pausedForHelp: "求助中",
} as const;

export function TaskDetailBody({
  task,
  controller,
}: {
  task: Task;
  controller: ReturnType<typeof useTaskDetail>;
}) {
  const { colors } = useTheme();
  const {
    focus,
    remainingTicks,
    remainingSec,
    plannedSec,
    history,
    effectiveHistoryDate,
    today,
    tickMuted,
    toggleTickMuted,
  } = controller;
  if (focus.phase === "idle") {
    return <TaskSummary task={task} controller={controller} />;
  }
  return (
    <>
      <Row
        style={{ justifyContent: "space-between", alignItems: "flex-start" }}
      >
        <View style={{ flex: 1, gap: 8 }}>
          <Label
            size={12}
            bold
            color={colors.primary}
            style={{ letterSpacing: 1 }}
          >
            {task.subject} · {task.daily ? "每日任务" : "普通任务"}
          </Label>
          <Label size={26} bold style={{ lineHeight: 36 }}>
            {task.title}
          </Label>
        </View>
        <View style={{ paddingTop: 5 }}>
          <BookMark />
        </View>
      </Row>
      <View style={{ alignItems: "center", gap: 18, paddingVertical: 12 }}>
        <View
          style={{
            width: 264,
            height: 264,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {Array.from({ length: 60 }, (_, index) => (
            <View
              key={index}
              style={{
                position: "absolute",
                width: 4,
                height: 12,
                borderRadius: 2,
                backgroundColor:
                  index < remainingTicks
                    ? colors.primary
                    : colors.outlineVariant,
                transform: [
                  { rotate: index * 6 + "deg" },
                  { translateY: -126 },
                ],
              }}
            />
          ))}
          <View style={{ alignItems: "center", gap: 6 }}>
            <Label size={12} color={colors.primary}>
              {isDone(task)
                ? "已完成"
                : remainingSec === 0
                  ? "本轮专注结束"
                  : PHASE_LABEL[focus.phase]}
            </Label>
            <Label
              accessibilityLabel={`已专注 ${Math.floor(focus.elapsedSec / 60)} 分 ${focus.elapsedSec % 60} 秒，剩余 ${Math.floor(remainingSec / 60)} 分 ${remainingSec % 60} 秒`}
              size={58}
              style={{
                lineHeight: 76,
                letterSpacing: -2,
                fontVariant: ["tabular-nums"],
              }}
            >
              {formatFocusDuration(remainingSec)}
            </Label>
            <Label muted size={12}>
              {remainingSec === 0
                ? "本轮预计用时已完成"
                : `本轮约 ${Math.round(plannedSec / 60)} 分钟`}
            </Label>
            {history?.items.some((item) => item.state !== "FINISHED") &&
              (!task.daily || effectiveHistoryDate === today) && (
                <Label muted size={12}>
                  第 {history.sessionCount} 轮
                </Label>
              )}
            <IconButton
              label={tickMuted ? "开启秒针音效" : "静音秒针音效"}
              icon={tickMuted ? "volume-mute" : "volume-high"}
              onPress={toggleTickMuted}
            />
            {tickMuted ? (
              <Label muted size={11}>
                秒针音效已静音
              </Label>
            ) : null}
          </View>
        </View>
        <TaskHistory task={task} controller={controller} />
      </View>
    </>
  );
}
