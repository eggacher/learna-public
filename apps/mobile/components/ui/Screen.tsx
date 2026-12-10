/** 旧页面容器：保留安全区、滚动、返回与底栏行为，待领域页面逐步迁移。 */
import React from "react";
import { Pressable, ScrollView, View } from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { MotiView } from "moti";
import { useReducedMotion } from "react-native-reanimated";
import { useRouter } from "expo-router";
import { useTheme } from "../../theme/ThemeProvider";
import { KeyboardScrollView } from "../layout/KeyboardScrollView";
import { Icon } from "./Icon";
import { Label } from "./Label";
import { Row } from "./Row";

interface ScreenProps {
  children?: React.ReactNode;
  title?: string;
  subtitle?: string;
  back?: boolean;
  scroll?: boolean;
  footer?: React.ReactNode;
  keyboardAware?: boolean;
  maxContentWidth?: number;
}

export function Screen({
  children,
  title,
  subtitle,
  back = false,
  scroll = true,
  footer,
  keyboardAware = false,
  maxContentWidth = 820,
}: ScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const ScrollContainer = keyboardAware ? KeyboardScrollView : ScrollView;
  const footerContent = footer ? (
    <View
      style={{
        paddingHorizontal: 20,
        paddingTop: 12,
        paddingBottom: Math.max(12, insets.bottom),
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ width: "100%", maxWidth: 820, alignSelf: "center" }}>
        {footer}
      </View>
    </View>
  ) : null;
  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      style={{ flex: 1, backgroundColor: colors.surface }}
    >
      <MotiView
        from={{
          opacity: reducedMotion ? 1 : 0,
          translateY: reducedMotion ? 0 : 4,
        }}
        animate={{ opacity: 1, translateY: 0 }}
        transition={{
          opacity: { type: "timing", duration: reducedMotion ? 0 : 240 },
          translateY: {
            type: "spring",
            damping: 30,
            stiffness: 300,
            mass: 0.8,
          },
        }}
        style={{ flex: 1 }}
      >
        <ScrollContainer
          {...(keyboardAware ? { footer: footerContent } : {})}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={scroll}
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingTop: 16,
            paddingBottom: footer ? 20 : 32 + insets.bottom,
            gap: 20,
            width: "100%",
            maxWidth: maxContentWidth,
            alignSelf: "center",
            ...(scroll ? {} : { flex: 1 }),
          }}
        >
          {back && (
            <Pressable
              accessibilityLabel="返回"
              accessibilityRole="button"
              onPress={() =>
                router.canGoBack() ? router.back() : router.replace("/(tabs)")
              }
              style={({ pressed }) => ({
                alignSelf: "flex-start",
                opacity: pressed ? 0.65 : 1,
                paddingVertical: 4,
              })}
            >
              <Row>
                <Icon name="arrow-back" color={colors.onSurface} />
                <Label size={14}>返回</Label>
              </Row>
            </Pressable>
          )}
          {title && (
            <View style={{ gap: 4 }}>
              <Label size={28} bold style={{ lineHeight: 36 }}>
                {title}
              </Label>
              {subtitle && (
                <Label size={14} muted>
                  {subtitle}
                </Label>
              )}
            </View>
          )}
          {children}
        </ScrollContainer>
        {!keyboardAware && footerContent}
      </MotiView>
    </SafeAreaView>
  );
}
