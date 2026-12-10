/** 任务详情控制器：协调专注、时长、记录与任务写操作，不决定页面布局。 */
import { useCallback, useEffect, useRef } from "react";
import { Alert } from "react-native";
import { useStudy } from "../store/StudyProvider";
import { ApiError, describeApiError } from "./api";
import { getTaskOccupancy } from "./tasks-api";
import { useTaskDuration } from "./use-task-duration";
import { useFocusSession } from "./use-focus-session";
import { useTaskHistory } from "./use-task-history";
import { useTaskMutations } from "./use-task-mutations";
import { useTaskScopedState } from "./use-task-scoped-state";
import { useTaskTickSound } from "./use-task-tick-sound";
import { useTodayReview } from "./use-review";

export function useTaskDetail(id: string) {
  const {
    tasks,
    tasksLoading,
    tasksError,
    completeTask,
    removeTask,
    refreshTasks,
    child,
  } = useStudy();
  const review = useTodayReview(child.id);
  const task = tasks.find((item) => item.id === id);
  const focus = useFocusSession(
    task ? { id: task.id, child: task.child } : undefined,
  );
  const { tickMuted, toggleTickMuted } = useTaskTickSound(
    focus.phase,
    focus.elapsedSec,
  );
  const [selectedMinutes, setSelectedMinutes] = useTaskScopedState<
    number | null
  >(id, null);
  const [roundEnded, setRoundEnded] = useTaskScopedState(id, false);
  const [selectingTime, setSelectingTime] = useTaskScopedState(id, false);
  const [closingRound, setClosingRound] = useTaskScopedState(id, false);
  const [adjusting, setAdjusting] = useTaskScopedState(id, false);
  const historyState = useTaskHistory(task, id, focus);
  const { refreshHistory } = historyState;
  const closingRef = useRef(false);
  const { sliderMinutes, updateSliderMinutes, commitMinutes, savingMinutes } =
    useTaskDuration(task, id, refreshTasks, setSelectedMinutes);
  const plannedSec =
    Math.max(
      1,
      focus.plannedMinutes ?? selectedMinutes ?? task?.minutes ?? 25,
    ) * 60;
  const mutations = useTaskMutations(id, task, focus, completeTask, removeTask);
  const { removing, mutating, leaseToRelease, setLeaseToRelease } = mutations;

  // 仅卸载详情页才收口会话；跳到求助页时保持求助暂停。
  const finishRef = useRef(focus.finish);
  useEffect(() => {
    finishRef.current = focus.finish;
  }, [focus.finish]);
  useEffect(
    () => () => {
      void finishRef.current();
    },
    [],
  );
  useEffect(() => {
    if (!focus.notice) {
      return;
    }
    Alert.alert("专注已结束", focus.notice);
    focus.clearNotice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus.notice]);

  const beginOrResume = useCallback(async () => {
    try {
      if (focus.phase === "idle") {
        await focus.start(selectedMinutes ?? task?.minutes ?? 25);
        setRoundEnded(false);
        setSelectingTime(false);
        void refreshHistory();
        return;
      }
      await focus.resume();
    } catch (error) {
      // 冲突发生时获取租约，允许用户明确解除后继续。
      if (
        task &&
        error instanceof ApiError &&
        error.problem.type === "TASK_OCCUPIED"
      ) {
        try {
          const result = await getTaskOccupancy(task.child, task.id);
          if (result.occupancy) {
            setLeaseToRelease(result.occupancy.leaseId);
            return;
          }
        } catch {
          // 查询占用失败时回退到原始错误。
        }
      }
      Alert.alert("开始失败", describeApiError(error));
    }
  }, [
    focus,
    task,
    selectedMinutes,
    refreshHistory,
    setLeaseToRelease,
    setRoundEnded,
    setSelectingTime,
  ]);

  const pauseOrStop = useCallback(async () => {
    try {
      await focus.pauseManually();
    } catch (error) {
      Alert.alert("暂停失败", describeApiError(error));
    }
  }, [focus]);

  const remainingSec = Math.max(0, plannedSec - focus.elapsedSec);
  const progress = Math.min(1, focus.elapsedSec / plannedSec);
  const remainingTicks = Math.round((1 - progress) * 60);
  const endRound = useCallback(async () => {
    if (closingRef.current) {
      return;
    }
    closingRef.current = true;
    setClosingRound(true);
    try {
      setSelectedMinutes(Math.round(plannedSec / 60));
      await focus.finishRound();
      setRoundEnded(true);
      await refreshHistory();
    } catch (error) {
      Alert.alert("结束本轮失败", `${describeApiError(error)}，请重试。`);
    } finally {
      closingRef.current = false;
      setClosingRound(false);
    }
  }, [
    focus,
    refreshHistory,
    plannedSec,
    setClosingRound,
    setRoundEnded,
    setSelectedMinutes,
  ]);
  useEffect(() => {
    if (focus.phase !== "running" || remainingSec !== 0) {
      return;
    }
    const timer = setTimeout(() => void endRound(), 0);
    return () => clearTimeout(timer);
  }, [focus.phase, remainingSec, endRound]);

  // 专注和写入操作不能跨任务，否则旧租约或迟到回调可能作用到新任务。
  const selectionDisabled =
    focus.phase !== "idle" ||
    focus.finishPending ||
    closingRound ||
    savingMinutes ||
    removing ||
    mutating ||
    leaseToRelease !== null;
  return {
    tasks,
    tasksLoading,
    tasksError,
    refreshTasks,
    review,
    task,
    focus,
    tickMuted,
    toggleTickMuted,
    selectedMinutes,
    setSelectedMinutes,
    roundEnded,
    setRoundEnded,
    selectingTime,
    setSelectingTime,
    closingRound,
    adjusting,
    setAdjusting,
    ...historyState,
    sliderMinutes,
    updateSliderMinutes,
    commitMinutes,
    savingMinutes,
    ...mutations,
    beginOrResume,
    pauseOrStop,
    remainingSec,
    remainingTicks,
    plannedSec,
    endRound,
    selectionDisabled,
  };
}
