/** 不重挂详情页时让临时状态跟随任务标识，忽略旧任务迟到的状态更新。 */
import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

export function useTaskScopedState<Value>(
  taskId: string | undefined,
  initialValue: Value,
): [Value, Dispatch<SetStateAction<Value>>] {
  const activeTaskId = useRef(taskId);
  activeTaskId.current = taskId;
  const [stored, setStored] = useState<{
    taskId: string | undefined;
    value: Value;
  }>({ taskId, value: initialValue });
  if (stored.taskId !== taskId) {
    // 换选时同步复位，避免先把上一任务的状态渲染到下一任务。
    setStored({ taskId, value: initialValue });
  }
  const value = stored.taskId === taskId ? stored.value : initialValue;
  const setValue = useCallback<Dispatch<SetStateAction<Value>>>(
    (next) => {
      // 异步回调可能在换选后才完成，不能覆盖当前任务的界面状态。
      if (activeTaskId.current !== taskId) {
        return;
      }
      setStored((previous) => {
        const currentValue =
          previous.taskId === taskId ? previous.value : initialValue;
        return {
          taskId,
          value:
            typeof next === "function"
              ? (next as (current: Value) => Value)(currentValue)
              : next,
        };
      });
    },
    [taskId, initialValue],
  );
  return [value, setValue];
}
