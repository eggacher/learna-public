/** 图标按钮：提供名称及足够的点击范围。 */
import React from "react";
import { Pressable } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon, type IconName } from "./Icon";

interface IconButtonProps {
  label: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
}

export function IconButton({
  label,
  icon,
  onPress,
  disabled = false,
}: IconButtonProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: colors.outlineVariant,
        borderRadius: 12,
        backgroundColor: colors.surface,
        opacity: disabled ? 0.45 : pressed ? 0.65 : 1,
      })}
    >
      <Icon name={icon} size={19} color={colors.onSurface} />
    </Pressable>
  );
}
