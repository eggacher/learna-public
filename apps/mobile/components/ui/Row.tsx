/** 提供带默认间距的水平排列，兼容旧页面迁移。 */
import React from "react";
import { View, type ViewStyle } from "react-native";
import { spacing } from "../../constants/tokens";

export function Row({
  children,
  style,
  accessibilityLabel,
}: React.PropsWithChildren<{
  style?: ViewStyle;
  accessibilityLabel?: string;
}>) {
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      style={[
        { flexDirection: "row", alignItems: "center", gap: spacing.md },
        style,
      ]}
    >
      {children}
    </View>
  );
}
