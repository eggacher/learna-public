/** 保留旧页面的语义标签，供迁移期间复用。 */
import React from "react";
import { View } from "react-native";
import { radius } from "../../constants/tokens";
import { useTheme } from "../../theme/ThemeProvider";
import { Label } from "./Label";

export function Chip({
  children,
  amber = false,
}: React.PropsWithChildren<{ amber?: boolean }>) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderRadius: radius.full,
        backgroundColor: amber
          ? colors.tertiaryContainer
          : colors.secondaryContainer,
      }}
    >
      <Label
        size={12}
        bold
        color={amber ? colors.onTertiaryContainer : colors.onSecondaryContainer}
      >
        {children}
      </Label>
    </View>
  );
}
