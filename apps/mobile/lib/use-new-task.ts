/** 新建任务控制器：维护表单、校验与保存状态，不决定页面布局和导航。 */
import { useState } from "react";
import { describeApiError } from "./api";
import { today, useStudy, type Subject } from "../store/StudyProvider";
import { useTodayReview } from "./use-review";

export function useNewTask() {
  const {
    addTask,
    child,
    profilesPhase,
    refreshProfiles,
    tasks,
    tasksLoading,
    tasksError,
    refreshTasks,
  } = useStudy();
  const review = useTodayReview(child.id);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState<Subject>("数学");
  const [daily, setDaily] = useState(false);
  const [minutes, setMinutes] = useState(20);
  const [reminderTime, setReminderTime] = useState("");
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const saveTask = async (): Promise<boolean> => {
    if (!title.trim()) {
      setError("请填写任务名称。");
      return false;
    }
    if (reminderTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) {
      setError("提醒时间请填写为 24 小时制，例如 19:30。");
      return false;
    }
    setSaving(true);
    try {
      await addTask({
        title: title.trim(),
        subject,
        daily,
        date: daily ? "" : today(),
        minutes,
        reminderTime: reminderTime || undefined,
      });
      return true;
    } catch (cause) {
      setError(describeApiError(cause));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return {
    child,
    profilesPhase,
    refreshProfiles,
    tasks,
    tasksLoading,
    tasksError,
    refreshTasks,
    reviewRemaining: review.view
      ? review.view.items.length - review.view.doneCount
      : null,
    title,
    setTitle,
    subject,
    setSubject,
    daily,
    setDaily,
    minutes,
    setMinutes,
    reminderTime,
    setReminderTime,
    showTimePicker,
    setShowTimePicker,
    error,
    saving,
    saveTask,
  };
}
