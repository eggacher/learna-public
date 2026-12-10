/** 带明确可访问状态的原型开关。 */
import React from "react";
import { Pressable, View } from "react-native";
import { colors } from "../../theme/tokens";

interface ToggleProps {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  role?: "switch" | "checkbox";
}

export function Toggle({
  label,
  value,
  onChange,
  disabled = false,
  role = "switch",
}: ToggleProps) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      aria-checked={value}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={{
        minWidth: 52,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <View
        style={{
          width: 42,
          height: 24,
          borderRadius: 12,
          backgroundColor: value ? colors.accent : colors.border,
          padding: 3,
          justifyContent: "center",
          alignItems: value ? "flex-end" : "flex-start",
        }}
      >
        <View
          style={{
            width: 18,
            height: 18,
            borderRadius: 9,
            backgroundColor: colors.card,
          }}
        />
      </View>
    </Pressable>
  );
}
