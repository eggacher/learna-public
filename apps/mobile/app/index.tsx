/**
 * 根路由：欢迎页已下线（S24 决策 7），未登录直接进登录页；
 * 已登录时由根布局的登录门禁转去今日。
 */
import { Redirect } from "expo-router";

export default function Index() {
  return <Redirect href="/account" />;
}
