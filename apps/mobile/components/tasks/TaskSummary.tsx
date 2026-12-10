/** 非专注状态的任务摘要：真实事实、时长调整与专注记录入口。 */
import React from "react";
import { Pressable, Text, View } from "react-native";
import type { useTaskDetail } from "../../lib/use-task-detail";
import { isDone, type Task } from "../../store/StudyProvider";
import { colors } from "../../theme/tokens";
import { MinuteSlider } from "../MinuteSlider";
import { FactBar } from "../ui/FactBar";
import { TaskHistory } from "./TaskHistory";

export function TaskSummary({
  task,
  controller,
}: {
  task: Task;
  controller: ReturnType<typeof useTaskDetail>;
}) {
  const {
    adjusting,
    setAdjusting,
    sliderMinutes,
    savingMinutes,
    updateSliderMinutes,
    commitMinutes,
    history,
    totalFocusSeconds,
    roundEnded,
  } = controller;
  // 新学科没有专属配色时必须兜底：否则标签样式为 undefined，整张任务卡白屏。
  const subjectPalette =
    {
      数学: { foreground: colors.math, background: colors.mathSoft },
      语文: { foreground: colors.chinese, background: colors.chineseSoft },
      英语: { foreground: colors.english, background: colors.englishSoft },
      道法: { foreground: colors.morality, background: colors.moralitySoft },
      历史: { foreground: colors.history, background: colors.historySoft },
      地理: { foreground: colors.geography, background: colors.geographySoft },
      物理: { foreground: colors.physics, background: colors.physicsSoft },
      化学: { foreground: colors.chemistry, background: colors.chemistrySoft },
      生物: { foreground: colors.biology, background: colors.biologySoft },
    }[task.subject] ?? { foreground: colors.other, background: colors.otherSoft };
  const description = isDone(task)
    ? "今天已经完成，干得漂亮。"
    : task.dictation
      ? `${task.dictation.payload.sectionLabel} · ${task.dictation.payload.words.length} 个词。`
      : task.daily
        ? "不设结束日期。每天完成一次，不补打卡。"
        : "做完点「完成」，之后可以拍一页检查。";
  return (
    <View style={{ gap: 18 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <View
          style={{
            backgroundColor: subjectPalette.background,
            borderRadius: 12,
            paddingHorizontal: 10,
            paddingVertical: 4,
          }}
        >
          <Text
            style={{
              color: subjectPalette.foreground,
              fontSize: 12,
              fontWeight: "700",
            }}
          >
            {task.subject}
          </Text>
        </View>
        <View
          style={{
            backgroundColor: isDone(task)
              ? colors.successSoft
              : colors.accentSoft,
            borderRadius: 12,
            paddingHorizontal: 10,
            paddingVertical: 4,
          }}
        >
          <Text
            style={{
              color: isDone(task) ? colors.success : colors.accent,
              fontSize: 12,
              fontWeight: "700",
            }}
          >
            {isDone(task)
              ? "已完成"
              : task.overdue
                ? "延期任务"
                : task.daily
                  ? "每日打卡"
                  : "今天"}
          </Text>
        </View>
      </View>
      <Text
        accessibilityRole="header"
        style={{ color: colors.ink, fontSize: 30, fontWeight: "800" }}
      >
        {task.title}
      </Text>
      <Text style={{ color: colors.secondaryText, fontSize: 14 }}>
        {description}
      </Text>
      <FactBar
        facts={[
          { label: "预计用时", value: `${task.minutes} 分钟` },
          {
            label: "已专注",
            value: history
              ? `${Math.floor(totalFocusSeconds / 60)} 分钟`
              : "读取中",
          },
          { label: "提醒", value: task.reminderTime || "未设置" },
        ]}
      />
      {!isDone(task) && !roundEnded && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="调整时长"
          onPress={() => setAdjusting(!adjusting)}
          style={{
            minHeight: 44,
            justifyContent: "center",
            alignSelf: "flex-start",
          }}
        >
          <Text style={{ color: colors.secondaryText, fontWeight: "700" }}>
            {adjusting ? "收起时长调整" : "调整时长"}
          </Text>
        </Pressable>
      )}
      {adjusting && !isDone(task) && !roundEnded && (
        <View style={{ gap: 4 }}>
          <Text style={{ color: colors.secondaryText }}>
            预计用时 {sliderMinutes} 分钟{savingMinutes ? "（保存中…）" : ""}
          </Text>
          <MinuteSlider
            value={sliderMinutes}
            disabled={savingMinutes}
            onChange={updateSliderMinutes}
            onCommit={(minutes) => void commitMinutes(minutes)}
          />
        </View>
      )}
      <TaskHistory task={task} controller={controller} />
    </View>
  );
}
