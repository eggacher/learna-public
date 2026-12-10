/** 旧页面使用的书本装饰图标，后续随页面迁移替换。 */
import React from "react";
import { View } from "react-native";
import { radius } from "../../constants/tokens";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon } from "./Icon";

export function BookMark({ large = false }: { large?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: large ? 112 : 48,
        height: large ? 112 : 48,
        borderRadius: large ? radius.extraLarge : radius.large,
        backgroundColor: colors.primaryContainer,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name="book-outline"
        size={large ? 52 : 24}
        color={colors.onPrimaryContainer}
      />
      <View
        style={{
          position: "absolute",
          right: large ? 14 : 5,
          top: large ? 10 : 3,
        }}
      >
        <Icon name="sparkles" size={large ? 22 : 12} color={colors.accent} />
      </View>
    </View>
  );
}
