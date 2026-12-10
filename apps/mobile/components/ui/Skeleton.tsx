/** 在列表原位置显示读取占位，避免加载时布局跳动。 */
import React from "react";
import { View } from "react-native";
import { colors } from "../../theme/tokens";

export function Skeleton({
  rows = 4,
  accessibilityLabel = "正在读取",
}: {
  rows?: number;
  accessibilityLabel?: string;
}) {
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="progressbar"
      style={{ gap: 16, padding: 12 }}
    >
      {Array.from({ length: rows }, (_, index) => (
        <View
          key={index}
          style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
        >
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 12,
              backgroundColor: colors.border,
            }}
          />
          <View style={{ flex: 1, gap: 6 }}>
            <View
              style={{
                height: 8,
                width: "70%",
                borderRadius: 4,
                backgroundColor: colors.border,
              }}
            />
            <View
              style={{
                height: 8,
                width: "44%",
                borderRadius: 4,
                backgroundColor: colors.border,
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
