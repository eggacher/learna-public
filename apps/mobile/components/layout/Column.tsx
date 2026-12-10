/** 自适应分栏的单列：横排时按权重分配空间，纵排时按内容自然撑高。 */
import React from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useFormFactor } from "../../theme/FormFactorProvider";

interface ColumnProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** 横排时的宽度权重；纵排不生效，避免在滚动容器里互相覆盖。 */
  weight?: number;
}

export function Column({ children, style, weight }: ColumnProps) {
  const formFactor = useFormFactor();
  return (
    <View
      style={[
        { minWidth: 0, gap: 20 },
        formFactor === "expanded"
          ? { flex: weight ?? 1 }
          : { width: "100%", flexGrow: 0, flexShrink: 0 },
        style,
      ]}
    >
      {children}
    </View>
  );
}
