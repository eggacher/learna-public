/** 原型语义提示条，用颜色和文字共同表达状态。 */
import React from "react";
import { Text, View } from "react-native";
import { colors } from "../../theme/tokens";

interface NoticeProps {
  children: React.ReactNode;
  tone?: "neutral" | "success" | "warning" | "error";
}

const tones = {
  neutral: { foreground: colors.secondaryText, background: colors.background },
  success: { foreground: colors.success, background: colors.successSoft },
  warning: { foreground: colors.warning, background: colors.warningSoft },
  error: { foreground: colors.error, background: colors.errorSoft },
};

export function Notice({ children, tone = "neutral" }: NoticeProps) {
  const palette = tones[tone];
  return (
    <View
      style={{
        backgroundColor: palette.background,
        borderRadius: 10,
        padding: 12,
      }}
    >
      <Text style={{ color: palette.foreground, fontSize: 14, lineHeight: 21 }}>
        {children}
      </Text>
    </View>
  );
}
