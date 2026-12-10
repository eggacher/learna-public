# 关键文件完整内容

运行步骤见 README.md；以下内容为交付时的源码快照，后续修改以源文件为准。

## package.json

```json
{
  "name": "shixizhi-mobile",
  "version": "1.0.0",
  "main": "index.js",
  "dependencies": {
    "@expo/vector-icons": "^15.0.2",
    "expo": "~58.0.21",
    "expo-constants": "~58.0.14",
    "expo-font": "~58.0.11",
    "expo-image-picker": "~58.0.10",
    "expo-linking": "~58.0.15",
    "expo-router": "~58.0.28",
    "expo-speech": "~58.0.3",
    "expo-status-bar": "~58.0.4",
    "expo-system-ui": "~58.0.7",
    "moti": "^0.30.0",
    "react": "19.3.0",
    "react-dom": "19.3.0",
    "react-native": "0.88.0",
    "react-native-gesture-handler": "~3.3.0",
    "react-native-reanimated": "4.7.1",
    "react-native-safe-area-context": "~5.10.1",
    "react-native-screens": "~4.30.0",
    "react-native-web": "~0.21.4",
    "react-native-worklets": "0.13.0"
  },
  "devDependencies": {
    "@playwright/test": "^1.64.1",
    "@types/react": "~19.3.0",
    "babel-preset-expo": "~58.0.22",
    "eslint": "^9.0.0",
    "eslint-config-expo": "~58.0.4",
    "prettier": "^3.9.10",
    "typescript": "~6.0.3"
  },
  "scripts": {
    "start": "expo start",
    "android": "expo run:android",
    "ios": "expo run:ios",
    "web": "expo start --web",
    "typecheck": "tsc --noEmit",
    "export:web": "expo export --platform web",
    "test:e2e": "playwright test",
    "format": "prettier --write \"app/**/*.{ts,tsx}\" \"components/*.tsx\" \"store/*.tsx\" \"theme/*.tsx\" \"constants/*.ts\"",
    "lint": "expo lint"
  },
  "private": true
}
```

## index.js

```javascript
import "react-native-gesture-handler";
import "expo-router/entry";
```

## babel.config.js

```javascript
module.exports = function (api) {
  api.cache(true);
  return { presets: ["babel-preset-expo"] };
};
```

## app/_layout.tsx

```tsx
import React from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider, useTheme } from "../theme/ThemeProvider";
import { StudyProvider } from "../store/StudyProvider";
function Routes() {
  const { dark, colors } = useTheme();
  return (
    <>
      <StatusBar style={dark ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.surface },
          animation: "slide_from_right",
          animationDuration: 300,
        }}
      />
    </>
  );
}
export default function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <StudyProvider>
            <Routes />
          </StudyProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
```

## app/index.tsx

```tsx
import { View } from "react-native";
import { useRouter } from "expo-router";
import {
  BookMark,
  Button,
  Chip,
  DemoNote,
  Enter,
  Label,
  Row,
  Screen,
} from "../components/ui";
import { useTheme } from "../theme/ThemeProvider";
export default function Welcome() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <Screen>
      <Row style={{ justifyContent: "space-between", paddingVertical: 8 }}>
        <Label size={16} bold>
          时习之
        </Label>
        <Label size={12} muted>
          学习，也可以从容一点
        </Label>
      </Row>
      <Enter>
        <View
          style={{
            minHeight: 320,
            borderRadius: 28,
            backgroundColor: colors.surfaceContainer,
            alignItems: "center",
            justifyContent: "center",
            gap: 24,
            padding: 24,
          }}
        >
          <BookMark large />
          <View style={{ alignItems: "center", gap: 8 }}>
            <Label
              size={32}
              bold
              style={{ textAlign: "center", lineHeight: 42 }}
            >
              学一点，习一点。
            </Label>
            <Label size={14} muted style={{ textAlign: "center" }}>
              让今天学过的，成为明天会的。
            </Label>
          </View>
        </View>
      </Enter>
      <Enter delay={60}>
        <View style={{ gap: 12 }}>
          <Label size={20} bold>
            每一小步，都算数
          </Label>
          <Label size={15} muted>
            安排今天的学习，解开卡住的题目。{"\n"}
            小书童陪你慢慢想，也陪你记得复习。
          </Label>
          <Row style={{ flexWrap: "wrap" }}>
            <Chip>自主安排</Chip>
            <Chip>引导解惑</Chip>
            <Chip>温故知新</Chip>
          </Row>
        </View>
      </Enter>
      <View style={{ gap: 12, marginTop: 8 }}>
        <Button
          title="开始体验"
          icon="arrow-forward"
          onPress={() => router.replace("/(tabs)")}
        />
        <Button
          secondary
          title="登录 / 创建账号"
          onPress={() => router.push("/account")}
        />
        <DemoNote />
      </View>
      <Label size={12} muted style={{ textAlign: "center" }}>
        学而时习之，不亦说乎。{"\n"}面向 9–15 岁的学习工具
      </Label>
    </Screen>
  );
}
```

## app/(tabs)/_layout.tsx

```tsx
import { Tabs } from "expo-router";
import { MotiView } from "moti";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Easing, useReducedMotion } from "react-native-reanimated";
import { Icon, IconName } from "../../components/ui";
import { useTheme } from "../../theme/ThemeProvider";

function TabIcon({ name, selected }: { name: IconName; selected: boolean }) {
  const { colors, dark } = useTheme();
  const reducedMotion = useReducedMotion();
  return (
    <MotiView
      animate={{
        backgroundColor: selected
          ? colors.secondaryContainer
          : dark
            ? colors.surfaceContainerLow
            : colors.surfaceContainer,
        scale: selected ? 1 : 0.96,
      }}
      transition={{
        backgroundColor: {
          type: "timing",
          duration: reducedMotion ? 0 : 180,
          easing: Easing.out(Easing.cubic),
        },
        scale: {
          type: "timing",
          duration: reducedMotion ? 0 : 180,
          easing: Easing.out(Easing.cubic),
        },
      }}
      style={{
        width: 64,
        height: 32,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={name}
        size={22}
        color={selected ? colors.onSecondaryContainer : colors.onSurfaceVariant}
      />
    </MotiView>
  );
}
export default function TabLayout() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const tabs: [string, string, IconName, IconName][] = [
    ["index", "今日", "sunny-outline", "sunny"],
    ["chat", "解惑", "chatbubble-ellipses-outline", "chatbubble-ellipses"],
    ["mistakes", "错题本", "book-outline", "book"],
    ["insights", "学情", "stats-chart-outline", "stats-chart"],
    ["profile", "我的", "person-outline", "person"],
  ];
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.onSurface,
        tabBarInactiveTintColor: colors.onSurfaceVariant,
        tabBarStyle: {
          backgroundColor: dark
            ? colors.surfaceContainerLow
            : colors.surfaceContainer,
          borderTopWidth: 0,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          height: 80 + insets.bottom,
          paddingTop: 8,
          paddingBottom: insets.bottom + 8,
          elevation: 0,
        },
        tabBarIconStyle: { width: 64, height: 32 },
        tabBarItemStyle: { gap: 4 },
        tabBarLabelStyle: { fontSize: 11, lineHeight: 16, fontWeight: "600" },
      }}
    >
      {tabs.map(([name, title, outline, filled]) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title,
            tabBarIcon: ({ focused }) => (
              <TabIcon name={focused ? filled : outline} selected={focused} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
```

## app/(tabs)/index.tsx

```tsx
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import {
  Button,
  Card,
  Chip,
  DemoNote,
  Enter,
  Icon,
  Label,
  MotionPressable,
  Row,
  Screen,
  Section,
} from "../../components/ui";
import { isDone, today, useStudy } from "../../store/StudyProvider";
import { useTheme } from "../../theme/ThemeProvider";

export default function Home() {
  const router = useRouter();
  const { child, tasks, mistakes } = useStudy();
  const { colors } = useTheme();
  const done = tasks.filter(isDone).length;
  const due = mistakes.filter((m) => !m.reviewed);
  const sorted = [...tasks].sort(
    (a, b) =>
      Number(isDone(a)) - Number(isDone(b)) ||
      Number(b.date < today() && !b.daily) -
        Number(a.date < today() && !a.daily),
  );
  return (
    <Screen>
      <Row style={{ justifyContent: "space-between", paddingVertical: 4 }}>
        <View style={{ gap: 4, flex: 1 }}>
          <Label size={13} muted>
            {new Date().toLocaleDateString("zh-CN", {
              month: "long",
              day: "numeric",
              weekday: "long",
            })}
          </Label>
          <Label size={28} bold style={{ lineHeight: 36 }}>
            你好，{child.name}
          </Label>
        </View>
        <Pressable
          accessibilityLabel="切换孩子档案"
          accessibilityRole="button"
          onPress={() => router.push("/(tabs)/profile")}
          style={({ pressed }) => ({
            width: 48,
            height: 48,
            borderRadius: 24,
            backgroundColor: colors.secondaryContainer,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Label bold size={18} color={colors.onSecondaryContainer}>
            {child.name.slice(0, 1)}
          </Label>
        </Pressable>
      </Row>
      <Enter>
        <Card
          style={{
            borderRadius: 28,
            padding: 24,
            gap: 16,
            backgroundColor: colors.surfaceContainerHigh,
          }}
        >
          <Row style={{ justifyContent: "space-between" }}>
            <Row style={{ gap: 8 }}>
              <Icon name="sunny-outline" size={18} color={colors.primary} />
              <Label size={13} bold color={colors.primary}>
                今日小目标
              </Label>
            </Row>
            <Label size={12} muted>
              {done} / {tasks.length} 已完成
            </Label>
          </Row>
          <Label size={22} bold style={{ lineHeight: 32 }}>
            不用一口气做完，{"\n"}先完成眼前这一件。
          </Label>
          <View
            style={{
              height: 6,
              backgroundColor: colors.surfaceContainerHighest,
              borderRadius: 99,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                height: 6,
                borderRadius: 99,
                width: `${tasks.length ? (done / tasks.length) * 100 : 0}%`,
                backgroundColor: colors.primary,
              }}
            />
          </View>
          <Label size={13} muted>
            一步一步来，每一件都算数。
          </Label>
        </Card>
      </Enter>
      <Row style={{ gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Button
            secondary
            icon="camera-outline"
            title="检查作业"
            onPress={() => router.push("/check")}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            secondary
            icon="add"
            title="新建任务"
            onPress={() => router.push("/task/new")}
          />
        </View>
      </Row>
      <View style={{ gap: 12 }}>
        <Section title="今天要做的" trailing="按自己的节奏来" />
        {sorted.length === 0 && (
          <Card>
            <Label muted>今天还没有任务，先安排一件小事吧。</Label>
          </Card>
        )}
        {sorted.map((task, i) => (
          <Enter key={task.id} delay={i * 60}>
            <MotionPressable
              accessibilityLabel={task.title}
              onPress={() => router.push(`/task/${task.id}`)}
            >
              <Card style={{ gap: 8 }}>
                <Row>
                  <View
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 16,
                      backgroundColor: colors.secondaryContainer,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon
                      name={
                        isDone(task)
                          ? "checkmark-circle"
                          : task.subject === "数学"
                            ? "shapes-outline"
                            : "language-outline"
                      }
                      color={colors.onSecondaryContainer}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Label
                      size={15}
                      bold
                      style={{
                        textDecorationLine: isDone(task)
                          ? "line-through"
                          : "none",
                      }}
                    >
                      {task.title}
                    </Label>
                    <Label size={12} muted>
                      {task.subject} · 预计 {task.minutes} 分钟
                      {task.daily ? " · 每日打卡" : ""}
                    </Label>
                  </View>
                  <Icon
                    name="chevron-forward"
                    size={18}
                    color={colors.onSurfaceVariant}
                  />
                </Row>
                {isDone(task) ? (
                  <Chip>
                    已完成
                    {!task.daily && task.date < today() ? " · 延期完成" : ""}
                  </Chip>
                ) : !task.daily && task.date < today() ? (
                  <Chip amber>延期 · 还在这里等你</Chip>
                ) : null}
              </Card>
            </MotionPressable>
          </Enter>
        ))}
      </View>
      <View style={{ gap: 12 }}>
        <Section title="温故，才会知新" />
        <Card style={{ borderRadius: 28, padding: 20 }}>
          <Row>
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: 16,
                backgroundColor: colors.tertiaryContainer,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon
                name="leaf-outline"
                size={24}
                color={colors.onTertiaryContainer}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Label size={16} bold>
                今天有 {due.length} 道题等你复习
              </Label>
              <Label muted size={13}>
                换一道相似的新题，看看是不是真的会了。
              </Label>
            </View>
          </Row>
          <Button
            title={due.length ? "去复习一下" : "看看我的错题"}
            secondary
            onPress={() => router.push("/(tabs)/mistakes")}
          />
        </Card>
      </View>
      <DemoNote />
    </Screen>
  );
}
```

## app/task/[id].tsx

```tsx
import { useCallback, useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import {
  BookMark,
  Button,
  Chip,
  ConfirmDialog,
  Label,
  Screen,
} from "../../components/ui";
import { isDone, useStudy } from "../../store/StudyProvider";
import { useTheme } from "../../theme/ThemeProvider";
export default function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { tasks, completeTask, removeTask } = useStudy();
  const task = tasks.find((t) => t.id === id);
  const { colors } = useTheme();
  const [running, setRunning] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [finished, setFinished] = useState(false);
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") setRunning(false);
    });
    return () => sub.remove();
  }, []);
  useFocusEffect(useCallback(() => () => setRunning(false), []));
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    let elapsed = 0;
    const timer = setInterval(() => {
      const next = Math.floor((Date.now() - start) / 1000);
      const delta = next - elapsed;
      elapsed = next;
      if (delta > 0) setSeconds((previous) => previous + delta);
    }, 300);
    return () => clearInterval(timer);
  }, [running]);
  if (!task) return <Screen back title="任务已移除" />;
  if (finished)
    return (
      <Screen title="这一件，完成啦！">
        <BookMark large />
        <Label muted>给自己的认真点个赞。作业已经完成，检查是可选的。</Label>
        <Button title="拍照检查作业" onPress={() => router.replace("/check")} />
        <Button
          secondary
          title="不用检查，回到今日"
          onPress={() => router.dismissTo("/(tabs)")}
        />
      </Screen>
    );
  return (
    <Screen
      back
      title={task.title}
      subtitle={`${task.subject} · ${task.daily ? "每日任务" : "普通任务"}`}
    >
      <Chip>
        {isDone(task) ? "已完成" : running ? "专注中" : "准备好，再开始"}
      </Chip>
      <View style={{ alignItems: "center", paddingVertical: 32, gap: 24 }}>
        <View
          style={{
            width: 236,
            height: 236,
            borderRadius: 118,
            borderWidth: 9,
            borderColor: colors.secondaryContainer,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Label size={48} bold style={{ fontVariant: ["tabular-nums"] }}>
            {String(Math.floor(seconds / 60)).padStart(2, "0")}:
            {String(seconds % 60).padStart(2, "0")}
          </Label>
          <Label muted>专注用时</Label>
        </View>
        <Label muted size={13}>
          切到其他 App 会暂停，回来后手动继续。
        </Label>
      </View>
      {!isDone(task) && (
        <>
          <Button
            icon={running ? "pause" : "play"}
            title={running ? "暂停一下" : seconds ? "继续专注" : "开始专注"}
            onPress={() => setRunning(!running)}
          />
          <Button
            secondary
            title="卡住了，问问小书童"
            onPress={() => {
              setRunning(false);
              router.push({
                pathname: "/tutor",
                params: { topic: task.title },
              });
            }}
          />
          <Button
            secondary
            title={task.daily ? "完成今天的打卡" : "完成这项作业"}
            onPress={() => {
              setRunning(false);
              completeTask(id);
              setFinished(true);
            }}
          />
        </>
      )}
      <Button
        secondary
        title={task.daily ? "删除整个长期任务" : "移除任务"}
        onPress={() => setRemoving(true)}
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
          setRemoving(false);
          removeTask(id);
          router.dismissTo("/(tabs)");
        }}
      />
    </Screen>
  );
}
```

## theme/ThemeProvider.tsx

```tsx
import React, { createContext, useContext, useState } from "react";
import { useColorScheme } from "react-native";
import { palettes } from "../constants/tokens";
type Mode = "system" | "light" | "dark";
const ThemeContext = createContext({
  colors: palettes.light,
  dark: false,
  mode: "light" as Mode,
  setMode: (_: Mode) => {},
});
export function ThemeProvider({ children }: React.PropsWithChildren) {
  const system = useColorScheme();
  const [mode, setMode] = useState<Mode>("light");
  const dark = (mode === "system" ? system : mode) === "dark";
  return (
    <ThemeContext.Provider
      value={{
        colors: dark ? palettes.dark : palettes.light,
        dark,
        mode,
        setMode,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}
export const useTheme = () => useContext(ThemeContext);
```

## constants/tokens.ts

```tsx
/** Material 3 semantic colors, derived from the app's botanical green. */
export const palettes = {
  light: {
    primary: "#356B53",
    onPrimary: "#FFFFFF",
    primaryContainer: "#B9EFD1",
    onPrimaryContainer: "#002113",
    secondary: "#50655A",
    onSecondary: "#FFFFFF",
    secondaryContainer: "#D3E9DA",
    onSecondaryContainer: "#0E2016",
    tertiary: "#6B5D38",
    onTertiary: "#FFFFFF",
    tertiaryContainer: "#F5E1B5",
    onTertiaryContainer: "#251A00",
    surface: "#F7FAF5",
    surfaceContainerLowest: "#FFFFFF",
    surfaceContainerLow: "#F1F5EF",
    surfaceContainer: "#EAF0E9",
    surfaceContainerHigh: "#E3EAE2",
    surfaceContainerHighest: "#DDE4DC",
    onSurface: "#191D1A",
    onSurfaceVariant: "#414D45",
    outline: "#718078",
    outlineVariant: "#C0CEC3",
    error: "#BA1A1A",
    onError: "#FFFFFF",
    errorContainer: "#FFDAD6",
    onErrorContainer: "#410002",
  },
  dark: {
    primary: "#A1D2B2",
    onPrimary: "#003824",
    primaryContainer: "#28503B",
    onPrimaryContainer: "#C0EAD0",
    secondary: "#B5CBB9",
    onSecondary: "#22352A",
    secondaryContainer: "#314A3A",
    onSecondaryContainer: "#D4E8D8",
    tertiary: "#D4BC8A",
    onTertiary: "#3A2F0F",
    tertiaryContainer: "#4B4029",
    onTertiaryContainer: "#EBD5A7",
    surface: "#141C18",
    surfaceContainerLowest: "#101713",
    surfaceContainerLow: "#1B2620",
    surfaceContainer: "#202C25",
    surfaceContainerHigh: "#2A3830",
    surfaceContainerHighest: "#35453A",
    onSurface: "#E2EAE3",
    onSurfaceVariant: "#B5C5B9",
    outline: "#8E9F92",
    outlineVariant: "#46574B",
    error: "#FFB4AB",
    onError: "#690005",
    errorContainer: "#93000A",
    onErrorContainer: "#FFDAD6",
  },
};
export type Palette = typeof palettes.light;
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;
export const radius = {
  medium: 12,
  large: 16,
  card: 20,
  extraLarge: 28,
  full: 999,
} as const;
export const typography = {
  display: { fontSize: 32, lineHeight: 40, fontWeight: "700" as const },
  headline: { fontSize: 28, lineHeight: 36, fontWeight: "700" as const },
  title: { fontSize: 20, lineHeight: 28, fontWeight: "700" as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: "400" as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: "600" as const },
} as const;
```
## components/ui/

`components/ui.tsx` 这个汇总文件已在 S24 步 9 删除：现在每个基础组件一个文件
（`components/ui/Label.tsx`、`Button.tsx`、`Panel.tsx`、`RingGauge.tsx` 等），
导入时直接写 `import { Label } from "../components/ui/Label"`。
本文件其余小节是交付时的源码快照，早于该拆分，如需最新内容请看源文件。
