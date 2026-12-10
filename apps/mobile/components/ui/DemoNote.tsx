/** 标识演示数据，避免误认为结果来自真实服务。 */
import React from "react";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon } from "./Icon";
import { Label } from "./Label";
import { Row } from "./Row";

export function DemoNote({
  children = "原型演示 · AI 结果为示例，未连接后台",
}: React.PropsWithChildren) {
  const { colors } = useTheme();
  return (
    <Row style={{ gap: 8 }}>
      <Icon
        name="information-circle-outline"
        size={16}
        color={colors.onSurfaceVariant}
      />
      <Label muted size={12} style={{ flex: 1 }}>
        {children}
      </Label>
    </Row>
  );
}
