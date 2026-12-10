/** 预计用时草稿和保存：只对当前任务及当前服务端值生效。 */
import { useState, type Dispatch, type SetStateAction } from "react";
import { Alert } from "react-native";
import type { Task } from "../store/StudyProvider";
import { describeApiError } from "./api";
import { updateTaskEstimatedMinutes } from "./tasks-api";
import { useTaskScopedState } from "./use-task-scoped-state";

export function useTaskDuration(
  task: Task | undefined,
  id: string,
  refreshTasks: () => Promise<void>,
  setSelectedMinutes: Dispatch<SetStateAction<number | null>>,
) {
  const [sliderDraft, setSliderDraft] = useState<{
    taskId: string;
    sourceMinutes: number;
    value: number;
  } | null>(null);
  const [savingMinutes, setSavingMinutes] = useTaskScopedState(id, false);
  // 其他任务或服务端值改变后，旧草稿不能覆盖新的真实值。
  const sliderMinutes =
    task &&
    sliderDraft?.taskId === task.id &&
    sliderDraft.sourceMinutes === task.minutes
      ? sliderDraft.value
      : (task?.minutes ?? 20);
  const updateSliderMinutes = (minutes: number) => {
    if (task) {
      setSliderDraft({
        taskId: task.id,
        sourceMinutes: task.minutes,
        value: minutes,
      });
    }
  };
  const commitMinutes = async (minutes: number) => {
    if (!task || savingMinutes || minutes === task.minutes) {
      return;
    }
    setSavingMinutes(true);
    try {
      await updateTaskEstimatedMinutes(task.child, task.id, minutes);
      await refreshTasks();
      setSelectedMinutes(minutes);
    } catch (error) {
      Alert.alert("调整时长失败", describeApiError(error));
      setSliderDraft(null);
    } finally {
      setSavingMinutes(false);
    }
  };
  return { sliderMinutes, updateSliderMinutes, commitMinutes, savingMinutes };
}
