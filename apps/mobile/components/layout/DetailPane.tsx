/** 详情区域统一放置内容和操作；键盘打开时收起次级操作。 */
import React, { useEffect, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors, radii } from "../../theme/tokens";

interface DetailPaneProps {
  children: React.ReactNode;
  primaryAction?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function DetailPane({
  children,
  primaryAction,
  secondaryActions,
  style,
}: DetailPaneProps) {
  const formFactor = useFormFactor();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () =>
      setKeyboardVisible(true),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () =>
      setKeyboardVisible(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={[{ flex: 1, minWidth: 0, minHeight: 0 }, style]}
    >
      <View
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor:
            formFactor === "expanded" ? colors.card : colors.background,
          borderRadius: formFactor === "expanded" ? radii.large : 0,
        }}
      >
        <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
        {primaryAction || secondaryActions ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {primaryAction}
            {!keyboardVisible ? secondaryActions : null}
          </View>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}
