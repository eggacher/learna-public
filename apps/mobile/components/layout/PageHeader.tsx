/** 页面标题及返回、操作区域；不决定导航行为。 */
import React from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../theme/tokens";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  actions?: React.ReactNode;
}

export function PageHeader({
  title,
  subtitle,
  onBack,
  actions,
}: PageHeaderProps) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        minHeight: 44,
      }}
    >
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回"
          onPress={onBack}
          style={{
            width: 44,
            height: 44,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
          }}
        >
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
      ) : null}
      {/* 原型页头把副标题排在标题右侧同一行；窄屏放不下时整行换行，不压扁标题。 */}
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "baseline",
          columnGap: 12,
          rowGap: 2,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ color: colors.ink, fontSize: 26, fontWeight: "800" }}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: colors.secondaryText, fontSize: 14 }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {actions}
    </View>
  );
}
