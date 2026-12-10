/**
 * 小书童落地页：三种来源共用一个对话界面。
 * - `taskId`+`taskTitle`：专注途中求助（FOCUS_HELP，服务端对同任务未关闭会话复用）；
 * - `sessionId`：从「以前的对话」续开；
 * - `topic`/无参：解惑页带来的普通聊天（`topic` 预填输入框，孩子改完再发）。
 */
import { useLocalSearchParams } from "expo-router";
import { ChatScreen } from "../components/ChatScreen";
import type { TutorTarget } from "../lib/use-tutor";

export default function Tutor() {
  const { taskId, taskTitle, subject, sessionId, topic } = useLocalSearchParams<{
    taskId?: string;
    taskTitle?: string;
    subject?: string;
    sessionId?: string;
    topic?: string;
  }>();

  const target: TutorTarget = sessionId
    ? { kind: "resume", sessionId }
    : taskId
      ? {
          kind: "focus",
          taskId,
          taskTitle: taskTitle ?? "这道题",
          subject: subject ?? null,
        }
      : { kind: "general" };

  return <ChatScreen target={target} back initialDraft={topic ?? ""} />;
}
