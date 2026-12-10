/** 通用按钮：保留旧页面的语义、按压动画及无障碍名称。 */
import React from "react";
import { Pressable } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { radius } from "../../constants/tokens";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon, type IconName } from "./Icon";
import { Label } from "./Label";

interface ButtonProps {
  title: string;
  onPress: () => void;
  secondary?: boolean;
  icon?: IconName;
  disabled?: boolean;
  compact?: boolean;
  destructive?: boolean;
}

export function Button({
  title,
  onPress,
  secondary = false,
  icon,
  disabled = false,
  compact = false,
  destructive = false,
}: ButtonProps) {
  const { colors } = useTheme();
  const scale = useSharedValue(1);
  const reducedMotion = useReducedMotion();
  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  const foreground = secondary
    ? colors.primary
    : destructive
      ? colors.onError
      : colors.onPrimary;
  return (
    <Animated.View style={animated}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        disabled={disabled}
        onPress={onPress}
        onPressIn={() =>
          scale.set(
            withTiming(reducedMotion ? 1 : 0.96, {
              duration: reducedMotion ? 0 : 90,
            }),
          )
        }
        onPressOut={() =>
          scale.set(
            reducedMotion
              ? withTiming(1, { duration: 0 })
              : withSpring(1, { damping: 15, stiffness: 280, mass: 0.65 }),
          )
        }
        style={{
          minHeight: compact ? 40 : 52,
          backgroundColor: secondary
            ? colors.surfaceContainerLowest
            : destructive
              ? colors.error
              : colors.primary,
          borderWidth: secondary ? 1 : 0,
          borderColor: secondary ? colors.outline : colors.primary,
          opacity: disabled ? 0.45 : 1,
          paddingHorizontal: 16,
          paddingVertical: compact ? 8 : 12,
          borderRadius: compact ? radius.large : radius.full,
          alignItems: "center",
          flexDirection: "row",
          justifyContent: "center",
          gap: 8,
        }}
      >
        {icon && <Icon name={icon} size={20} color={foreground} />}
        <Label size={14} bold color={foreground}>
          {title}
        </Label>
      </Pressable>
    </Animated.View>
  );
}
