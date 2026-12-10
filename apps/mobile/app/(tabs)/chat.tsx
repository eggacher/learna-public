/**
 * 解惑（Tab）：普通聊天入口，不带任务上下文（拍板 #1 的两种入口之一）。
 * 具体某道题的专属对话在专注求助那边；这里可以提问、回顾错题、看学情。
 */
import { ChatScreen } from "../../components/ChatScreen";

export default function Chat() {
  return <ChatScreen target={{ kind: "general" }} />;
}
