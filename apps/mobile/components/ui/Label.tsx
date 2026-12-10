/** 统一文本字号、行高和主题前景色，兼容旧页面迁移。 */
import React from "react";
import { Text } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";

export function Label({
  children,
  size = 16,
  muted = false,
  bold = false,
  color,
  accessibilityRole,
  accessibilityLabel,
  numberOfLines,
  style,
}: React.PropsWithChildren<{
  size?: number;
  muted?: boolean;
  bold?: boolean;
  color?: string;
  accessibilityRole?: React.ComponentProps<typeof Text>["accessibilityRole"];
  accessibilityLabel?: string;
  numberOfLines?: number;
  style?: React.ComponentProps<typeof Text>["style"];
}>) {
  const { colors } = useTheme();
  return (
    <Text
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      numberOfLines={numberOfLines}
      style={[
        {
          color: color || (muted ? colors.onSurfaceVariant : colors.onSurface),
          fontSize: size,
          lineHeight: Math.round(size * 1.5),
          fontWeight: bold ? "700" : "400",
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
