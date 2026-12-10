/** 根布局：Provider 装配 + 登录门禁（未登录访问受保护路由一律跳登录页）。 */
import React, { useEffect } from "react";
import { Stack, usePathname, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider, useTheme } from "../theme/ThemeProvider";
import { FormFactorProvider } from "../theme/FormFactorProvider";
import { AppShell } from "../components/layout/AppShell";
import { useTabletNavigation } from "../components/layout/useTabletNavigation";
import { StudyProvider, useStudy } from "../store/StudyProvider";
import { SessionProvider, useSession } from "../lib/session";
import { NetworkNotice } from "../lib/network";
import { listenPushOpen } from "../lib/push";

/** 无需登录即可访问的路由；其余路由未登录时跳登录页。 */
const PUBLIC_ROUTES = new Set(["/", "/account", "/register"]);

function Gate({ children }: React.PropsWithChildren) {
  const { status } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const isPublic = PUBLIC_ROUTES.has(pathname);

  useEffect(() => {
    if (status === "unauthenticated" && !isPublic) {
      router.replace("/account");
    }
    // 已登录用户不必再停留在欢迎页与登录/注册页
    if (status === "authenticated" && isPublic) {
      router.replace("/(tabs)");
    }
  }, [status, pathname, isPublic, router]);

  // 会话恢复期间不闪受保护内容（恢复很快，公开页不受影响）
  if (status === "restoring" && !isPublic) {
    return null;
  }
  return <>{children}</>;
}

/**
 * 推送点击接线：推送是「从系统通知栏进 App」的另一个入口，
 * 必须挂在路由上下文里才能拿到 router；只在根布局挂一次，避免重复注册监听。
 */
function PushOpenBridge() {
  const router = useRouter();
  const { profiles, switchChild } = useStudy();
  useEffect(() => {
    const stop = listenPushOpen((route, childId) => {
      // 推送是按孩子发的：先把选中档案切到目标孩子再跳转，
      // 否则多孩家庭点「小红的周报」会看到当前选中孩子的页面。
      // id 不在档案列表里（过期/异常）就保持现选中人，不硬切。
      if (childId && profiles.some((profile) => profile.id === childId)) {
        switchChild(childId);
      }
      router.push(route as never);
    });
    return stop;
  }, [router, profiles, switchChild]);
  return null;
}

function Routes() {
  const { dark, colors } = useTheme();
  const tabletNavigation = useTabletNavigation();
  return (
    <>
      <PushOpenBridge />
      <StatusBar style={dark ? "light" : "dark"} />
      <AppShell>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.surface },
            animation: "slide_from_right",
            animationDuration: 300,
            orientation: tabletNavigation ? "landscape" : "default",
          }}
        />
      </AppShell>
    </>
  );
}

export default function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <FormFactorProvider>
          <ThemeProvider>
            <SessionProvider>
              <NetworkNotice />
              <Gate>
                <StudyProvider>
                  <Routes />
                </StudyProvider>
              </Gate>
            </SessionProvider>
          </ThemeProvider>
        </FormFactorProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
