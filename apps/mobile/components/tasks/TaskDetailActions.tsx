/** 任务详情操作：保留直接完成、检查、专注、求助和移除入口。 */
import React from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { isDone, type Task } from "../../store/StudyProvider";
import { colors } from "../../theme/tokens";
import type { useTaskDetail } from "../../lib/use-task-detail";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { TaskRoundEnded } from "./TaskRoundEnded";

interface TaskDetailActionsProps {
  task: Task;
  controller: ReturnType<typeof useTaskDetail>;
}

export function TaskDetailActions({
  task,
  controller,
}: TaskDetailActionsProps) {
  const router = useRouter();
  const {
    focus,
    roundEnded,
    beginOrResume,
    closingRound,
    mutating,
    complete,
    remainingSec,
    endRound,
    pauseOrStop,
    setRemoving,
  } = controller;
  const completed = isDone(task);
  const summary = focus.phase === "idle" && !roundEnded;
  const askForHelp = async () => {
    await focus.pauseForHelp();
    // 传任务快照，服务端复用同一任务的求助对话。
    router.push({
      pathname: "/tutor",
      params: { taskId: task.id, taskTitle: task.title, subject: task.subject },
    });
  };
  return (
    <View style={{ gap: 12 }}>
      {task.dictation ? (
        <View style={{ gap: 8 }}>
          <Label size={13} bold>
            听写 · {task.dictation.payload.sectionLabel}（
            {task.dictation.payload.words.length} 个词）
          </Label>
          {task.done ? (
            <Button
              secondary
              title="看听写成绩"
              onPress={() => router.push(`/dictation/${task.id}`)}
            />
          ) : (
            <Button
              title="开始听写"
              onPress={() => router.push(`/dictation/${task.id}`)}
            />
          )}
        </View>
      ) : null}
      {roundEnded && !completed && <TaskRoundEnded controller={controller} />}
      {summary && (
        <View style={{ gap: 8 }}>
          {!completed && (
            <Button
              icon="play"
              title="开始专注"
              disabled={mutating}
              onPress={() => void beginOrResume()}
            />
          )}
          <Row style={{ gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button
                secondary
                icon="camera-outline"
                title="拍一页检查"
                onPress={() =>
                  router.push({
                    pathname: "/check",
                    params: { taskId: task.id },
                  })
                }
              />
            </View>
            {!completed && (
              <View style={{ flex: 1 }}>
                <Button
                  secondary
                  title="问小书童"
                  onPress={() => void askForHelp()}
                />
              </View>
            )}
          </Row>
          {!completed && (
            <Button
              secondary
              title={task.daily ? "完成今天的打卡" : "完成这项作业"}
              disabled={mutating || focus.finishPending}
              onPress={() => void complete()}
            />
          )}
        </View>
      )}
      {!summary && !roundEnded && !completed && (
        <>
          <Row style={{ gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button
                icon={focus.phase === "running" ? "pause" : "play"}
                title={
                  focus.phase === "running"
                    ? "暂停"
                    : remainingSec === 0
                      ? "本轮已结束"
                      : "继续"
                }
                disabled={focus.phase === "starting" || closingRound}
                onPress={() => {
                  void (remainingSec === 0
                    ? endRound()
                    : focus.phase === "running"
                      ? pauseOrStop()
                      : beginOrResume());
                }}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title={task.daily ? "完成今天的打卡" : "完成这项作业"}
                disabled={closingRound || focus.finishPending || mutating}
                onPress={() => void complete()}
              />
            </View>
          </Row>
          <Label muted size={11} style={{ textAlign: "center" }}>
            切到其他 App 会暂停，回来后手动继续。
          </Label>
          {!focus.finishPending && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="卡住了，问小书童"
              onPress={() => void askForHelp()}
              style={{
                minHeight: 44,
                alignSelf: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: colors.accent, fontWeight: "700" }}>
                卡住了，问小书童
              </Text>
            </Pressable>
          )}
        </>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={task.daily ? "删除整个长期任务" : "移除任务"}
        onPress={() => {
          if (!focus.finishPending) {
            setRemoving(true);
          }
        }}
        style={{
          minHeight: 44,
          justifyContent: "center",
          alignSelf: "flex-end",
        }}
      >
        <Text style={{ color: colors.secondaryText, fontSize: 12 }}>
          {task.daily ? "删除整个长期任务" : "移除任务"}
        </Text>
      </Pressable>
    </View>
  );
}
