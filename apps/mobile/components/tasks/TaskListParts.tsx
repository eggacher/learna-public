/** 任务列表共用件：表头进度、任务行与复习入口；今日页与主从列共用。 */
import React from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { isDone, type Task } from "../../store/StudyProvider";
import { colors } from "../../theme/tokens";
import { Skeleton } from "../ui/Skeleton";

/** 任务行无障碍描述：步骤、状态、学科与用时，与今日页路径语义一致。 */
export function taskRowHint(task: Task, index: number, total: number): string {
  const complete = isDone(task);
  const current = index === 0 && !complete;
  const step = complete
    ? "已完成"
    : current
      ? "接下来"
      : index === total - 1
        ? "最后"
        : "然后";
  return [
    `第 ${index + 1} 步，共 ${total} 步`,
    step,
    `${task.subject}，预计 ${task.minutes} 分钟${task.daily ? "，每日打卡" : ""}`,
    ...(task.overdue ? [complete ? "延期完成" : "延期任务"] : []),
  ].join("；");
}

export function TaskListHead({
  loading,
  error,
  total,
  completed,
}: {
  loading: boolean;
  error: string;
  total: number;
  completed: number;
}) {
  return (
    <View>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text style={{ color: colors.ink, fontSize: 16, fontWeight: "700" }}>
          今天要做的事
        </Text>
        <Text style={{ color: colors.secondaryText, fontSize: 12 }}>
          {loading
            ? "读取中"
            : error
              ? "未读取"
              : `${completed} / ${total} 完成`}
        </Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={`今日任务进度：${completed} / ${total} 项已完成`}
        accessibilityValue={{
          min: 0,
          max: Math.max(total, 1),
          now: completed,
        }}
        style={{
          height: 6,
          marginTop: 12,
          backgroundColor: colors.border,
          borderRadius: 3,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            height: 6,
            width: `${total ? (completed / total) * 100 : 0}%`,
            backgroundColor: colors.success,
          }}
        />
      </View>
    </View>
  );
}

export function TaskRow({
  task,
  index,
  selected = false,
  disabled = false,
  hint,
  showMinutesInMeta = false,
  onPress,
}: {
  task: Task;
  index: number;
  selected?: boolean;
  disabled?: boolean;
  hint?: string;
  /** 今日页行保留路径语义：未完成的元信息里带用时；主从列行不重复展示。 */
  showMinutesInMeta?: boolean;
  onPress: () => void;
}) {
  const done = isDone(task);
  const overdue = !!task.overdue;
  const status = done
    ? overdue
      ? "已完成 · 延期完成"
      : "已完成"
    : overdue
      ? "延期任务"
      : task.daily
        ? "每日打卡"
        : "今天";
  // web 的 accessible description 靠隐藏描述节点桥出，原生端直接用 accessibilityHint。
  const hintId = React.useId();
  const hintProps =
    Platform.OS === "web" && hint ? { "aria-describedby": hintId } : {};
  return (
    <>
      <Pressable
        {...hintProps}
        accessibilityRole="button"
        accessibilityLabel={task.title}
        accessibilityHint={hint}
        accessibilityState={{ selected, disabled }}
        aria-selected={selected}
        disabled={disabled}
        onPress={onPress}
        style={{
          minHeight: 62,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          padding: 8,
          borderRadius: 10,
          borderWidth: selected ? 1 : 0,
          borderColor: colors.ink,
          backgroundColor: selected ? colors.background : "transparent",
          opacity: done || disabled ? 0.55 : 1,
        }}
      >
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: done ? colors.success : colors.border,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: done ? colors.successSoft : colors.card,
          }}
        >
          <Text
            style={{
              color: done ? colors.success : colors.secondaryText,
              fontSize: 12,
            }}
          >
            {done ? "✓" : index + 1}
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={2}
            style={{
              color: colors.ink,
              fontSize: 14,
              fontWeight: "700",
              textDecorationLine: done ? "line-through" : "none",
            }}
          >
            {task.title}
          </Text>
          <Text style={{ color: colors.secondaryText, fontSize: 12 }}>
            {showMinutesInMeta && !done
              ? `${task.subject} · ${task.minutes} 分钟 · ${status}`
              : `${task.subject} · ${status}`}
          </Text>
        </View>
        <Text style={{ color: colors.secondaryText, fontSize: 12 }}>
          {task.minutes} 分钟
        </Text>
      </Pressable>
      {Platform.OS === "web" && hint ? (
        <Text nativeID={hintId} style={{ display: "none" }}>
          {hint}
        </Text>
      ) : null}
    </>
  );
}

export function TaskRowsSkeleton({ label }: { label: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Skeleton accessibilityLabel={label} />
    </View>
  );
}

export function ReviewCta({
  remaining,
  disabled = false,
  onPress,
}: {
  remaining: number | null;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="去错题本看看"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 64,
        borderRadius: 12,
        padding: 12,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        backgroundColor: colors.ink,
      }}
    >
      <Ionicons name="book-outline" size={24} color={colors.card} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.card, fontWeight: "700", fontSize: 15 }}>
          {remaining === null ? "去错题本看看" : `今日复习还有 ${remaining} 道`}
        </Text>
        <Text style={{ color: colors.card, fontSize: 12, opacity: 0.75 }}>
          换一道同题型的新题试试
        </Text>
      </View>
      <Text style={{ color: colors.card, fontSize: 16 }}>→</Text>
    </Pressable>
  );
}
