/** 任务完成、移除与占用解除：写入期间锁住详情换选。 */
import { useCallback } from "react";
import { Alert } from "react-native";
import type { Task } from "../store/StudyProvider";
import { describeApiError } from "./api";
import { forceReleaseTaskOccupancy } from "./tasks-api";
import type { FocusSessionHandle } from "./use-focus-session";
import { useTaskScopedState } from "./use-task-scoped-state";

type TaskMutation = (id: string, leaseId?: string) => Promise<void>;

export function useTaskMutations(
  id: string,
  task: Task | undefined,
  focus: FocusSessionHandle,
  completeTask: TaskMutation,
  removeTask: TaskMutation,
) {
  const [finished, setFinished] = useTaskScopedState(id, false);
  const [removing, setRemoving] = useTaskScopedState(id, false);
  const [mutating, setMutating] = useTaskScopedState(id, false);
  const [leaseToRelease, setLeaseToRelease] = useTaskScopedState<string | null>(
    id,
    null,
  );

  const complete = useCallback(async () => {
    if (!id || focus.finishPending || mutating) {
      return;
    }
    setMutating(true);
    try {
      await completeTask(id, focus.leaseId ?? undefined);
      focus.finishSilently();
      setFinished(true);
    } catch (error) {
      Alert.alert("完成失败", describeApiError(error));
    } finally {
      setMutating(false);
    }
  }, [completeTask, focus, id, mutating, setFinished, setMutating]);

  const releaseOccupancy = async (resume: () => Promise<void>) => {
    const leaseId = leaseToRelease;
    setLeaseToRelease(null);
    if (!task || !leaseId) {
      return;
    }
    setMutating(true);
    try {
      await forceReleaseTaskOccupancy(task.child, task.id, leaseId);
      // 解除后自动重试原操作，开始失败由调用方处理。
      await resume();
    } catch (error) {
      Alert.alert("解除失败", describeApiError(error));
    } finally {
      setMutating(false);
    }
  };

  const removeCurrentTask = async (): Promise<boolean> => {
    setRemoving(false);
    setMutating(true);
    try {
      await removeTask(id, focus.leaseId ?? undefined);
      focus.finishSilently();
      return true;
    } catch (error) {
      Alert.alert("移除失败", describeApiError(error));
      return false;
    } finally {
      setMutating(false);
    }
  };

  return {
    finished,
    removing,
    setRemoving,
    mutating,
    leaseToRelease,
    setLeaseToRelease,
    complete,
    releaseOccupancy,
    removeCurrentTask,
  };
}
