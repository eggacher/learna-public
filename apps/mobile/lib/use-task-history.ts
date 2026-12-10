/** 任务专注记录：按任务隔离加载状态和日期，并计算当前轮次的增量。 */
import { useCallback, useLayoutEffect, useRef } from "react";
import { Alert } from "react-native";
import { useFocusEffect } from "expo-router";
import type { FocusHistoryResponse } from "@learna/contracts";
import type { Task } from "../store/StudyProvider";
import { describeApiError } from "./api";
import { getFocusHistory } from "./focus-api";
import type { FocusSessionHandle } from "./use-focus-session";
import { useTaskScopedState } from "./use-task-scoped-state";

export function useTaskHistory(
  task: Task | undefined,
  taskId: string | undefined,
  focus: FocusSessionHandle,
) {
  const [history, setHistory] = useTaskScopedState<FocusHistoryResponse | null>(
    taskId,
    null,
  );
  const [showHistory, setShowHistory] = useTaskScopedState(taskId, false);
  const [historyDate, setHistoryDate] = useTaskScopedState<string | undefined>(
    taskId,
    undefined,
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const effectiveHistoryDate = task?.daily ? (historyDate ?? today) : undefined;
  const activeTaskId = useRef(taskId);
  useLayoutEffect(() => {
    activeTaskId.current = taskId;
  }, [taskId]);

  const changeHistoryDate = (days: number) => {
    const current = new Date(`${effectiveHistoryDate ?? today}T00:00:00Z`);
    current.setUTCDate(current.getUTCDate() + days);
    setHistoryDate(current.toISOString().slice(0, 10));
  };
  const refreshHistory = useCallback(async () => {
    if (!task) {
      return;
    }
    try {
      setHistory(
        await getFocusHistory(task.child, task.id, effectiveHistoryDate),
      );
    } catch (error) {
      if (activeTaskId.current === task.id) {
        Alert.alert("读取专注记录失败", describeApiError(error));
      }
    }
  }, [task, effectiveHistoryDate, setHistory]);
  useFocusEffect(
    useCallback(() => {
      void refreshHistory();
    }, [refreshHistory]),
  );
  const loadMoreHistory = async () => {
    if (!task || !history?.nextCursor) {
      return;
    }
    try {
      const next = await getFocusHistory(
        task.child,
        task.id,
        effectiveHistoryDate,
        history.nextCursor,
      );
      setHistory((previous) =>
        previous
          ? { ...next, items: [...previous.items, ...next.items] }
          : next,
      );
    } catch (error) {
      if (activeTaskId.current === task.id) {
        Alert.alert("读取专注记录失败", describeApiError(error));
      }
    }
  };

  // 统计接口包含活跃会话的取数时刻，页面只补上之后的专注秒数。
  const activeAtSnapshot =
    history?.items.find((item) => item.state !== "FINISHED")
      ?.focusDurationSec ?? 0;
  const shouldIncludeCurrentRound =
    focus.phase !== "idle" &&
    focus.phase !== "starting" &&
    (!task?.daily || effectiveHistoryDate === today);
  const currentRoundDelta = shouldIncludeCurrentRound
    ? Math.max(0, focus.elapsedSec - activeAtSnapshot)
    : 0;
  const totalFocusSeconds =
    (history?.focusDurationSec ?? 0) + currentRoundDelta;

  return {
    history,
    setHistory,
    showHistory,
    setShowHistory,
    today,
    effectiveHistoryDate,
    changeHistoryDate,
    refreshHistory,
    loadMoreHistory,
    totalFocusSeconds,
  };
}
