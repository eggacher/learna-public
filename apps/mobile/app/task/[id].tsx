/** 任务详情路由：读取参数并挂载共用页面。 */
import React from "react";
import { useLocalSearchParams } from "expo-router";
import { TaskDetailScreen } from "../../components/tasks/TaskDetailScreen";

export default function TaskDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TaskDetailScreen id={id} />;
}
