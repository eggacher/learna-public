/** 带无障碍数值的进度条，兼容旧页面与减少动态效果设置。 */
import React from "react";
import { View } from "react-native";
import { MotiView } from "moti";
import { Easing, useReducedMotion } from "react-native-reanimated";
import { radius } from "../../constants/tokens";
import { useTheme } from "../../theme/ThemeProvider";

interface ProgressBarProps {
  value: number;
  total: number;
  accessibilityLabel?: string;
}

export function ProgressBar({
  value,
  total,
  accessibilityLabel,
}: ProgressBarProps) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const percent =
    total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}
      style={{
        height: 10,
        backgroundColor: colors.surfaceContainerHighest,
        borderRadius: radius.full,
        overflow: "hidden",
      }}
    >
      <MotiView
        animate={{ width: `${percent}%` }}
        transition={{
          width: {
            type: "timing",
            duration: reducedMotion ? 0 : 620,
            easing: Easing.out(Easing.cubic),
          },
        }}
        style={{
          height: "100%",
          borderRadius: radius.full,
          backgroundColor: colors.primary,
        }}
      />
    </View>
  );
}
