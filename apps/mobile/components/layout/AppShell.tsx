/** 平板在根导航外保留分区导航；手机和不属于分区的页面原样透传。 */
import React from "react";
import { Ionicons } from "@expo/vector-icons";
import { usePathname, useRouter, useSegments, type Href } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors } from "../../theme/tokens";
import { navigationSection, type NavigationSection } from "./navigation";

const ITEMS: {
  section: NavigationSection;
  label: string;
  href: Href;
  icon: React.ComponentProps<typeof Ionicons>["name"];
}[] = [
  { section: "today", label: "今日", href: "/(tabs)", icon: "sunny-outline" },
  {
    section: "chat",
    label: "解惑",
    href: "/(tabs)/chat",
    icon: "chatbubble-ellipses-outline",
  },
  {
    section: "mistakes",
    label: "错题本",
    href: "/(tabs)/mistakes",
    icon: "book-outline",
  },
  {
    section: "insights",
    label: "学情",
    href: "/(tabs)/insights",
    icon: "stats-chart-outline",
  },
  {
    section: "profile",
    label: "我的",
    href: "/(tabs)/profile",
    icon: "person-outline",
  },
];

export function AppShell({ children }: React.PropsWithChildren) {
  const formFactor = useFormFactor();
  const pathname = usePathname();
  const segments = useSegments();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const section = navigationSection(pathname, segments[0] === "(tabs)");

  const showNavigation = formFactor !== "compact" && section !== null;
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "row",
        backgroundColor: colors.background,
      }}
    >
      {showNavigation ? (
        <View
          accessibilityLabel="主导航"
          style={{
            width: 88 + insets.left,
            paddingLeft: insets.left,
            paddingTop: insets.top + 22,
            paddingBottom: insets.bottom + 12,
            backgroundColor: colors.card,
            borderRightWidth: 1,
            borderRightColor: colors.border,
            alignItems: "center",
            gap: 6,
          }}
        >
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              backgroundColor: colors.ink,
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 18,
            }}
          >
            <Text style={{ color: "#FFFFFF", fontWeight: "800", fontSize: 20 }}>
              习
            </Text>
          </View>
          {ITEMS.map((item) => {
            const selected = item.section === section;
            return (
              <Pressable
                key={item.section}
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                accessibilityState={{ selected }}
                aria-selected={selected}
                onPress={() => router.navigate(item.href)}
                style={{
                  width: 68,
                  minHeight: 60,
                  paddingVertical: 10,
                  borderRadius: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 4,
                  backgroundColor: selected ? colors.accentSoft : "transparent",
                }}
              >
                <Ionicons
                  name={item.icon}
                  size={22}
                  color={selected ? colors.accent : colors.secondaryText}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: selected ? colors.accent : colors.secondaryText,
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </View>
  );
}
