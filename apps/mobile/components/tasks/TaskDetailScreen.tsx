/** 任务详情：组合控制器、主列表、详情与确认操作。 */
import React from "react";
import { useRouter } from "expo-router";
import { useTaskDetail } from "../../lib/use-task-detail";
import { MasterDetail } from "../layout/MasterDetail";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { Screen } from "../ui/Screen";
import { TaskCompletion } from "./TaskCompletion";
import { TaskDetailActions } from "./TaskDetailActions";
import { TaskDetailBody } from "./TaskDetailBody";
import { TaskMasterList } from "./TaskMasterList";

export function TaskDetailScreen({ id }: { id: string }) {
  const router = useRouter();
  const controller = useTaskDetail(id);
  const {
    task,
    tasks,
    tasksLoading,
    tasksError,
    review,
    refreshTasks,
    selectionDisabled,
    finished,
    leaseToRelease,
    setLeaseToRelease,
    beginOrResume,
    releaseOccupancy,
    removing,
    setRemoving,
    removeCurrentTask,
  } = controller;
  if (!task) {
    return <Screen back title="任务已移除" />;
  }
  const taskMaster = (
    <TaskMasterList
      tasks={tasks}
      loading={tasksLoading}
      error={tasksError}
      reviewRemaining={
        review.view
          ? Math.max(0, review.view.items.length - review.view.doneCount)
          : null
      }
      selectedId={task.id}
      disabled={selectionDisabled}
      onRetry={() => void refreshTasks()}
      onSelect={(nextId) => {
        if (!selectionDisabled && nextId !== task.id) {
          router.setParams({ id: nextId });
        }
      }}
      onOpenReview={() => router.navigate("/(tabs)/mistakes")}
    />
  );
  if (finished) {
    return (
      <MasterDetail testID="task-detail-layout" master={taskMaster}>
        <TaskCompletion />
      </MasterDetail>
    );
  }
  return (
    <MasterDetail testID="task-detail-layout" master={taskMaster}>
      <Screen
        back
        footer={<TaskDetailActions task={task} controller={controller} />}
      >
        <TaskDetailBody task={task} controller={controller} />
        <ConfirmDialog
          visible={leaseToRelease !== null}
          title="任务正在另一台设备专注"
          description="如果那台设备已经用不了了，可以解除占用后在这里继续；原设备的专注计时会就此中断。"
          confirmLabel="解除并继续"
          onCancel={() => setLeaseToRelease(null)}
          onConfirm={() => void releaseOccupancy(beginOrResume)}
        />
        <ConfirmDialog
          visible={removing}
          title={task.daily ? "删除整个长期任务？" : "移除这个任务？"}
          description={
            task.daily
              ? "删除后任务不再出现，也不再提醒和生成每日记录。之前的记录会保留。"
              : "移除后任务不再出现在待办中，历史记录会保留，且不算完成。"
          }
          confirmLabel={task.daily ? "确认删除" : "确认移除"}
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            void removeCurrentTask().then((removed) => {
              if (removed) {
                router.dismissTo("/(tabs)");
              }
            });
          }}
        />
      </Screen>
    </MasterDetail>
  );
}
