import { Tabs } from "expo-router";
import { MotiView } from "moti";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Easing, useReducedMotion } from "react-native-reanimated";
import type { IconName } from "../../components/ui/Icon";
import { Icon } from "../../components/ui/Icon";
import { useTheme } from "../../theme/ThemeProvider";
import { useTabletNavigation } from "../../components/layout/useTabletNavigation";

function TabIcon({ name, selected }: { name: IconName; selected: boolean }) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  return (
    <MotiView
      animate={{
        backgroundColor: selected ? colors.primaryContainer : "transparent",
        scale: reducedMotion || selected ? 1 : 0.92,
      }}
      transition={{
        backgroundColor: {
          type: "timing",
          duration: reducedMotion ? 0 : 180,
          easing: Easing.out(Easing.cubic),
        },
        scale: {
          type: "spring",
          damping: 15,
          stiffness: 260,
          mass: 0.65,
        },
      }}
      style={{
        width: 30,
        height: 30,
        borderRadius: 10,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={name}
        size={19}
        color={selected ? colors.onPrimaryContainer : colors.onSurfaceVariant}
      />
    </MotiView>
  );
}

export default function TabLayout() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const tabletNavigation = useTabletNavigation();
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
          display: tabletNavigation ? "none" : "flex",
          backgroundColor: dark ? colors.surfaceContainerLow : colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.outlineVariant,
          height: 60 + insets.bottom,
          paddingTop: 6,
          // 底部只保留系统安全区域，避免额外留白抬高导航项。
          paddingBottom: insets.bottom,
        },
        tabBarIconStyle: { width: 30, height: 30 },
        tabBarItemStyle: { gap: 2 },
        tabBarLabelStyle: { fontSize: 10, lineHeight: 14, fontWeight: "700" },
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
