/** 统一图标名称与主题默认色，兼容旧页面迁移。 */
import React from "react";
import { Ionicons } from "@expo/vector-icons";
import type { ColorValue } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";

export type IconName = React.ComponentProps<typeof Ionicons>["name"];

export function Icon({
  name,
  size = 22,
  color,
}: {
  name: IconName;
  size?: number;
  color?: ColorValue;
}) {
  const { colors } = useTheme();
  return (
    <Ionicons
      name={name}
      size={size}
      color={
        typeof color === "number" ? colors.primary : color || colors.primary
      }
    />
  );
}
