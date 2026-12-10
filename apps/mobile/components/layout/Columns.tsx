/** 自适应内容排列：宽屏横排，其他窗口纵排；不管理子组件状态。 */
import React from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useFormFactor } from "../../theme/FormFactorProvider";

export function Columns({
  children,
  style,
}: React.PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const formFactor = useFormFactor();
  return (
    <View
      style={[
        {
          flexDirection: formFactor === "expanded" ? "row" : "column",
          gap: 20,
          minWidth: 0,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
