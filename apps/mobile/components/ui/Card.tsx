/** 保留旧页面的卡片边界与主题切换动画，供迁移期间复用。 */
import React from "react";
import type { ViewStyle } from "react-native";
import { MotiView } from "moti";
import { Easing, useReducedMotion } from "react-native-reanimated";
import { radius, spacing } from "../../constants/tokens";
import { useTheme } from "../../theme/ThemeProvider";

export function Card({
  children,
  style,
}: React.PropsWithChildren<{ style?: ViewStyle }>) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const backgroundColor =
    typeof style?.backgroundColor === "string"
      ? style.backgroundColor
      : colors.surfaceContainerLowest;
  return (
    <MotiView
      animate={{ backgroundColor }}
      transition={{
        backgroundColor: {
          type: "timing",
          duration: reducedMotion ? 0 : 180,
          easing: Easing.out(Easing.cubic),
        },
      }}
      style={[
        {
          borderRadius: radius.card,
          padding: spacing.lg,
          gap: spacing.md,
          borderWidth: 1,
          borderColor: colors.outlineVariant,
        },
        style,
      ]}
    >
      {children}
    </MotiView>
  );
}
