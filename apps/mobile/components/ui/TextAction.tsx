/** 文本操作入口：统一可访问名称、点击区域和禁用反馈。 */
import React from "react";
import { Pressable } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon, type IconName } from "./Icon";
import { Label } from "./Label";
import { Row } from "./Row";

interface TextActionProps {
  title: string;
  onPress: () => void;
  icon?: IconName;
  disabled?: boolean;
}

export function TextAction({
  title,
  onPress,
  icon,
  disabled = false,
}: TextActionProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        alignSelf: "flex-start",
        justifyContent: "center",
        opacity: disabled ? 0.45 : pressed ? 0.65 : 1,
      })}
    >
      <Row style={{ gap: 6 }}>
        {icon && <Icon name={icon} size={16} color={colors.onSurface} />}
        <Label size={12} bold>
          {title}
        </Label>
        {!icon && <Label size={14}>↗</Label>}
      </Row>
    </Pressable>
  );
}
