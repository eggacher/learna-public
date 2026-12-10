/** 任务主列表内容：展示真实任务和复习摘要，选择及重试由页面控制器处理。 */
import React from "react";
import { Pressable, ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { isDone, type Task } from "../../store/StudyProvider";
import { colors } from "../../theme/tokens";
import { Panel } from "../ui/Panel";
import {
  ReviewCta,
  TaskListHead,
  TaskRow,
  TaskRowsSkeleton,
} from "./TaskListParts";

interface TaskMasterListProps {
  tasks: Task[];
  loading: boolean;
  error: string;
  reviewRemaining: number | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onOpenReview: () => void;
  selectedId?: string;
  disabled?: boolean;
}

export function TaskMasterList({
  tasks,
  loading,
  error,
  reviewRemaining,
  onRetry,
  onSelect,
  onOpenReview,
  selectedId,
  disabled = false,
}: TaskMasterListProps) {
  const completed = tasks.filter(isDone).length;
  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      accessibilityLabel="任务主列表"
      style={{ flex: 1, paddingVertical: 16, paddingLeft: 16 }}
    >
      <Panel style={{ flex: 1, gap: 12 }}>
        <TaskListHead
          loading={loading}
          error={error}
          total={tasks.length}
          completed={completed}
        />
        {loading ? (
          <TaskRowsSkeleton label="正在读取任务" />
        ) : error ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重试读取任务"
            onPress={onRetry}
            style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
          >
            <Text style={{ color: colors.error }}>{error} 点此重试。</Text>
          </Pressable>
        ) : (
          <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
            {tasks.length === 0 ? (
              <Text style={{ color: colors.secondaryText }}>
                今天还没有任务。
              </Text>
            ) : null}
            {tasks.map((task, index) => (
              <TaskRow
                key={task.id}
                task={task}
                index={index}
                selected={task.id === selectedId}
                disabled={disabled}
                onPress={() => onSelect(task.id)}
              />
            ))}
          </ScrollView>
        )}
        <ReviewCta
          remaining={reviewRemaining}
          disabled={disabled}
          onPress={onOpenReview}
        />
      </Panel>
    </SafeAreaView>
  );
}
