import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createTask as createRemoteTask, completeTask as completeRemoteTask, removeTask as removeRemoteTask, fetchTodayTasks } from "../lib/tasks-api";
import { apiFetch } from "../lib/api";
import { useSession } from "../lib/session";
import { cancelTaskReminders, syncTaskReminders } from "../lib/reminders";
import type { ChildProfile, DictationTaskDetail, TaskSubject, TaskView } from "@learna/contracts";
import { resolveTaskSubject, taskSubjectLabel } from "../lib/task-subjects";

function mapTask(item: TaskView): Task {
  return { id: item.taskId, child: item.childId, title: item.title,
    subject: taskSubjectLabel(item.subject), daily: item.type === "DAILY",
    date: item.planDate ?? "", overdue: item.status === "OVERDUE_PENDING" || item.status === "OVERDUE_DONE", minutes: item.estimatedMinutes ?? 20,
    done: item.status === "DONE" || item.status === "OVERDUE_DONE" ? today() : undefined,
    reminderTime: item.reminderTime ?? undefined,
    dictation: item.dictation };
}
/** 学科中文名；完整清单见 @learna/contracts 的 TASK_SUBJECTS（BUG-001）。 */
export type Subject = string;
export type Task = {
  id: string;
  child: string;
  title: string;
  subject: Subject;
  daily: boolean;
  date: string;
  overdue?: boolean;
  done?: string;
  removed?: boolean;
  minutes: number;
  reminderTime?: string;
  /** 听写载荷（S13）：DICTATION 任务携带词表快照，任务详情页据此进听写流程 */
  dictation?: DictationTaskDetail;
};
export type Mistake = {
  id: string;
  child: string;
  subject: Subject;
  topic: string;
  question: string;
  explanation: string;
  reviewed?: boolean;
};
export const today = () => new Date().toLocaleDateString("en-CA");
const shanghaiToday = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
export const sampleMistake = {
  id: "circle",
  subject: "数学" as Subject,
  topic: "几何 · 圆的面积",
  question: "一个圆的半径是 4 厘米，它的面积是多少？（π 取 3.14）",
  explanation:
    "圆的面积 = π × 半径 × 半径。代入半径 4，得到 3.14 × 4 × 4 = 50.24 平方厘米。注意不要把直径当成半径。",
};
type Profile = {
  id: string;
  name: string;
  grade: string;
  limit: number;
  pendingLimit?: number;
};
type Study = {
  profiles: Profile[];
  child: Profile;
  /** 档案列表的加载阶段：failed 表示「没读出来」，不能和「确实没有档案」混为一谈。 */
  profilesPhase: "loading" | "ready" | "failed";
  refreshProfiles: () => void;
  switchChild: (id: string) => void;
  /** 把真实档案同步进演示数据源：任务/错题页以 active 过滤，选中真实孩子后演示数据自然隐藏。 */
  syncChildProfile: (profile: Profile) => void;
  addChild: (name: string, grade: string) => void;
  tasks: Task[];
  addTask: (t: Omit<Task, "id" | "child">) => Promise<void>;
  completeTask: (id: string, leaseId?: string) => Promise<void>;
  removeTask: (id: string, leaseId?: string) => Promise<void>;
  tasksLoading: boolean;
  tasksError: string;
  refreshTasks: () => Promise<void>;
  mistakes: Mistake[];
  collect: (m: Omit<Mistake, "child">) => void;
  correct: (id: string) => void;
  review: (id: string) => void;
  setLimit: (n: number) => void;
};
const Context = createContext<Study | null>(null);
export function StudyProvider({ children }: React.PropsWithChildren) {
  const { status } = useSession();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [active, setActive] = useState("");
  const activeRef = useRef("");
  const requestVersion = useRef(0);
  const switchChild = useCallback((id: string) => {
    // 相同档案不会触发 state 更新，不能撤销正在加载的任务请求。
    if (activeRef.current === id) {
      return;
    }
    activeRef.current = id;
    requestVersion.current++;
    setActive(id);
  }, []);
  const profileRequestVersion = useRef(0);
  const [profilesPhase, setProfilesPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [profilesRetry, setProfilesRetry] = useState(0);
  const refreshProfiles = useCallback(() => setProfilesRetry((n) => n + 1), []);
  useEffect(() => {
    const version = ++profileRequestVersion.current;
    const initializeProfiles = async () => {
      if (status !== "authenticated") {
        setProfiles([]);
        switchChild("");
        setProfilesPhase("ready");
        return;
      }
      const selectedAtStart = activeRef.current;
      try {
        const result = await apiFetch<{ children: ChildProfile[] }>("/api/v1/children");
        if (version !== profileRequestVersion.current || selectedAtStart !== activeRef.current) return;
        const labels: Record<string, string> = { GRADE_3: "三年级", GRADE_4: "四年级", GRADE_5: "五年级", GRADE_6: "六年级", GRADE_7: "初一", GRADE_8: "初二", GRADE_9: "初三" };
        const next = result.children.map((profile) => ({ id: profile.childId, name: profile.nickname, grade: labels[profile.gradeLevel] ?? "未设置年级", limit: profile.reviewLimit }));
        setProfiles(next);
        switchChild(next.some((profile) => profile.id === activeRef.current) ? activeRef.current : next[0]?.id ?? "");
        setProfilesPhase("ready");
      } catch {
        if (version === profileRequestVersion.current && selectedAtStart === activeRef.current) {
          // 失败要如实标成 failed：把断网显示成「还没有孩子档案」会误导家长去建档案（S7 D 步走查发现）。
          setProfiles([]);
          switchChild("");
          setProfilesPhase("failed");
        }
      }
    };
    void initializeProfiles();
    return () => { profileRequestVersion.current++; };
  }, [status, switchChild, profilesRetry]);
  const [allTasks, setTasks] = useState<Task[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState("");
  const refreshTasks = useCallback(async () => {
    if (active !== activeRef.current) return;
    const version = ++requestVersion.current;
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(active)) {
      setTasksLoading(false);
      setTasksError("");
      setTasks([]);
      return;
    }
    setTasksLoading(true);
    setTasksError("");
    try {
      const result = await fetchTodayTasks(active);
      if (version === requestVersion.current) {
        const list = [...result.overdue, ...result.today, ...result.daily, ...result.done].map(mapTask);
        setTasks(list);
        // 本地提醒跟着今日列表走：刷新即对账，换孩子或换账号时旧排定也会被清掉。
        void syncTaskReminders(list);
      }
    } catch {
      if (version === requestVersion.current) {
        setTasks([]);
        setTasksError("任务加载失败，请重试。");
      }
    } finally {
      if (version === requestVersion.current) setTasksLoading(false);
    }
  }, [active]);
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => { if (!cancelled) return refreshTasks(); });
    return () => { cancelled = true; requestVersion.current++; };
  }, [refreshTasks]);
  useEffect(() => {
    if (status !== "authenticated" || !active) return;
    let loadedDate = shanghaiToday();
    const timer = setInterval(() => {
      const currentDate = shanghaiToday();
      if (currentDate !== loadedDate) {
        loadedDate = currentDate;
        void refreshTasks();
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [status, active, refreshTasks]);
  const [allMistakes, setMistakes] = useState<Mistake[]>([
    { ...sampleMistake, child: "kid1" },
    {
      id: "english",
      child: "kid1",
      subject: "英语",
      topic: "语法 · 一般现在时",
      question: "改正句子：She go to school every day.",
      explanation:
        "主语 She 是第三人称单数，一般现在时的动词要用 goes：She goes to school every day.",
    },
  ]);
  const child = profiles.find((p) => p.id === active) ?? { id: "", name: "请选择档案", grade: "", limit: 10 };
  const value: Study = {
    profiles,
    child,
    profilesPhase,
    refreshProfiles,
    switchChild,
    syncChildProfile: (profile) => {
      setProfiles((previous) => {
        const exists = previous.some((p) => p.id === profile.id);
        return exists
          ? previous.map((p) => (p.id === profile.id ? profile : p))
          : [...previous, profile];
      });
      switchChild(profile.id);
    },
    addChild: (name, grade) => {
      const id = String(Date.now());
      setProfiles((p) => [...p, { id, name, grade, limit: 10 }]);
      switchChild(id);
    },
    tasks: allTasks.filter((t) => t.child === active && !t.removed),
    tasksLoading,
    tasksError,
    refreshTasks,
    addTask: async (task) => {
      await createRemoteTask(active, { title: task.title, subject: resolveTaskSubject(task.subject), type: task.daily ? "DAILY" : "REGULAR", estimatedMinutes: task.minutes, reminderTime: task.reminderTime || null });
      if (activeRef.current === active) await refreshTasks();
    },
    completeTask: async (id, leaseId) => {
      await completeRemoteTask(active, id, leaseId);
      void cancelTaskReminders(id);
      if (activeRef.current === active) await refreshTasks();
    },
    removeTask: async (id, leaseId) => {
      await removeRemoteTask(active, id, leaseId);
      void cancelTaskReminders(id);
      if (activeRef.current === active) await refreshTasks();
    },
    mistakes: allMistakes.filter((m) => m.child === active),
    collect: (m) =>
      setMistakes((p) =>
        p.some((x) => x.id === m.id && x.child === active)
          ? p
          : [...p, { ...m, child: active }],
      ),
    correct: (id) =>
      setMistakes((p) => p.filter((m) => !(m.id === id && m.child === active))),
    review: (id) =>
      setMistakes((p) =>
        p.map((m) =>
          m.id === id && m.child === active ? { ...m, reviewed: true } : m,
        ),
      ),
    setLimit: (n) =>
      setProfiles((p) =>
        p.map((c) => (c.id === active ? { ...c, pendingLimit: n } : c)),
      ),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useStudy() {
  const context = useContext(Context);
  if (!context) throw new Error("StudyProvider missing");
  return context;
}
export const isDone = (t: Task) => !!t.done;
