/** 单选分段控件，选中状态和可访问名称由数据明确提供。 */
import React from "react";
import { Pressable, Text, View } from "react-native";
import { colors } from "../../theme/tokens";

interface Segment<Value extends string> {
  label: string;
  value: Value;
}

interface SegmentedControlProps<Value extends string> {
  options: readonly Segment<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}

export function SegmentedControl<Value extends string>({
  options,
  value,
  onChange,
}: SegmentedControlProps<Value>) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignSelf: "flex-start",
        backgroundColor: colors.background,
        padding: 4,
        borderRadius: 12,
        gap: 2,
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={{
              minHeight: 36,
              minWidth: 44,
              paddingHorizontal: 16,
              borderRadius: 9,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: selected ? colors.card : "transparent",
            }}
          >
            <Text
              style={{
                color: selected ? colors.ink : colors.secondaryText,
                fontSize: 14,
                fontWeight: "700",
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
