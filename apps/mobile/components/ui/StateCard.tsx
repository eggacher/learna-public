/** 页面空态与读取失败共用的说明卡；重试动作由调用方提供。 */
import React from "react";
import { Pressable, Text, View } from "react-native";
import { colors, radii } from "../../theme/tokens";

interface StateCardProps {
  title: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
}

export function StateCard({
  title,
  description,
  retryLabel = "重试",
  onRetry,
}: StateCardProps) {
  return (
    <View
      style={{
        flex: 1,
        minHeight: 200,
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        padding: 24,
        backgroundColor: colors.card,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: radii.large,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{
          color: colors.ink,
          fontSize: 18,
          fontWeight: "700",
          textAlign: "center",
        }}
      >
        {title}
      </Text>
      {description ? (
        <Text
          style={{
            color: colors.secondaryText,
            fontSize: 14,
            textAlign: "center",
          }}
        >
          {description}
        </Text>
      ) : null}
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
          onPress={onRetry}
          style={{
            minHeight: 44,
            paddingHorizontal: 18,
            borderRadius: 12,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.accent,
          }}
        >
          <Text style={{ color: colors.card, fontWeight: "700" }}>
            {retryLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
