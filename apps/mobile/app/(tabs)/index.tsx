/** 今日页：孩子当日任务列表，及检查、新建、资料库与复习入口。 */
import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { isDone, useStudy } from "../../store/StudyProvider";
import { colors } from "../../theme/tokens";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { PageHeader } from "../../components/layout/PageHeader";
import { PushPermissionHint } from "../../components/PushPermissionHint";
import {
  ReviewCta,
  TaskListHead,
  TaskRow,
  TaskRowsSkeleton,
  taskRowHint,
} from "../../components/tasks/TaskListParts";
import type { IconName } from "../../components/ui/Icon";
import { Button } from "../../components/ui/Button";
import { Icon } from "../../components/ui/Icon";
import { Screen } from "../../components/ui/Screen";
import { Panel } from "../../components/ui/Panel";

/** 页头入口按钮：窄屏只显示图标，宽屏带文字；新建任务用深色主按钮。 */
function HeaderAction({
  icon,
  label,
  withLabel,
  primary = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  withLabel: boolean;
  primary?: boolean;
  onPress: () => void;
}) {
  const foreground = primary ? "#FFFFFF" : colors.ink;
  if (!withLabel) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => ({
          width: 42,
          height: 42,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: primary ? colors.ink : colors.background,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Icon name={icon} size={20} color={foreground} />
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 44,
        paddingHorizontal: 16,
        borderRadius: 12,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        backgroundColor: primary ? colors.ink : colors.card,
        borderWidth: 1,
        borderColor: primary ? colors.ink : colors.border,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={18} color={foreground} />
      <Text style={{ color: foreground, fontWeight: "700", fontSize: 15 }}>
        {label}
      </Text>
    </Pressable>
  );
}

export default function Home() {
  const router = useRouter();
  const { child, tasks, mistakes, tasksLoading, tasksError, refreshTasks } =
    useStudy();
  const expanded = useFormFactor() !== "compact";
  const done = tasks.filter((task) => isDone(task)).length;
  const due = mistakes.filter((mistake) => !mistake.reviewed);
  const sorted = [...tasks].sort(
    (a, b) =>
      Number(isDone(a)) - Number(isDone(b)) ||
      Number(!!b.overdue) - Number(!!a.overdue),
  );
  const now = new Date();
  const date = `${now.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })} ${now.toLocaleDateString("zh-CN", { weekday: "short" })}`;

  const openTask = (taskId: string) => {
    // 听写任务有 dictation 快照，进听写页；普通任务进任务详情。
    const task = tasks.find((item) => item.id === taskId);
    router.push(task?.dictation ? `/dictation/${taskId}` : `/task/${taskId}`);
  };

  return (
    <Screen>
      <PushPermissionHint surface="tasks" />
      <PageHeader
        title="今日"
        subtitle={`${date} · ${child.name}${expanded ? "的学习路径" : ""}`}
        actions={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <HeaderAction
              icon="library-outline"
              label="资料库"
              withLabel={expanded}
              onPress={() => router.push("/materials")}
            />
            <HeaderAction
              icon="camera-outline"
              label="检查作业"
              withLabel={expanded}
              onPress={() => router.push("/check")}
            />
            <HeaderAction
              icon="add"
              label="新建任务"
              withLabel={expanded}
              primary
              onPress={() => router.push("/task/new")}
            />
            <Pressable
              accessibilityLabel="切换孩子档案"
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => router.push("/(tabs)/profile")}
              style={({ pressed }) => ({
                width: 40,
                height: 40,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: colors.ink,
                  backgroundColor: colors.accentSoft,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{ color: colors.ink, fontWeight: "700", fontSize: 12 }}
                >
                  {child.name.slice(-1)}
                </Text>
              </View>
            </Pressable>
          </View>
        }
      />
      <Panel style={{ gap: 12 }}>
        <TaskListHead
          loading={tasksLoading}
          error={tasksError}
          total={tasks.length}
          completed={done}
        />
        {tasksLoading ? (
          <TaskRowsSkeleton label="正在读取任务" />
        ) : tasksError ? (
          <View style={{ gap: 10, paddingVertical: 8 }}>
            <Text style={{ color: colors.error }}>{tasksError}</Text>
            <Button
              secondary
              title="重试加载"
              onPress={() => {
                void refreshTasks();
              }}
            />
          </View>
        ) : sorted.length === 0 ? (
          <View style={{ gap: 6, paddingVertical: 12 }}>
            <Text
              style={{ color: colors.ink, fontWeight: "700", fontSize: 15 }}
            >
              路径还是空的
            </Text>
            <Text style={{ color: colors.secondaryText, fontSize: 13 }}>
              今天还没有任务，先安排一件小事吧。
            </Text>
            <View style={{ marginTop: 10 }}>
              <Button
                icon="add"
                title="安排一件小事"
                onPress={() => router.push("/task/new")}
              />
            </View>
          </View>
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled">
            {sorted.map((task, index) => (
              <TaskRow
                key={task.id}
                task={task}
                index={index}
                hint={taskRowHint(task, index, sorted.length)}
                showMinutesInMeta
                onPress={() => openTask(task.id)}
              />
            ))}
          </ScrollView>
        )}
        <ReviewCta
          remaining={due.length}
          onPress={() => router.push("/(tabs)/mistakes")}
        />
      </Panel>
    </Screen>
  );
}
