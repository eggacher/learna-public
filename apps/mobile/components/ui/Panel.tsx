/** 原型面板：提供卡片边界与内边距，不管理内部滚动。 */
import React from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radii } from "../../theme/tokens";

export function Panel({
  children,
  style,
}: React.PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <View
      style={[
        {
          minWidth: 0,
          minHeight: 0,
          backgroundColor: colors.card,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: radii.large,
          padding: 20,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
