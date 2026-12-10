/** 带按压反馈的按钮容器，保留网页端无障碍描述。 */
import React from "react";
import {
  Platform,
  Pressable,
  Text,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

interface MotionPressableProps {
  children?: React.ReactNode;
  onPress: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: React.ComponentProps<typeof Pressable>["accessibilityState"];
  style?: StyleProp<ViewStyle>;
}

export function MotionPressable({
  children,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  accessibilityState,
  style,
}: MotionPressableProps) {
  const scale = useSharedValue(1);
  const reducedMotion = useReducedMotion();
  const hintId = React.useId();
  const webDescriptionProps =
    Platform.OS === "web" && accessibilityHint
      ? { "aria-describedby": hintId }
      : {};
  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  return (
    <Animated.View style={animated}>
      <Pressable
        {...webDescriptionProps}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={accessibilityState}
        aria-selected={accessibilityState?.selected}
        onPress={onPress}
        style={style}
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
      >
        {children}
      </Pressable>
      {Platform.OS === "web" && accessibilityHint && (
        <Text nativeID={hintId} style={{ display: "none" }}>
          {accessibilityHint}
        </Text>
      )}
    </Animated.View>
  );
}
