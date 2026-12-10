/** 输入框统一聚焦状态与边框，同时保留调用方的焦点回调。 */
import React, { useContext, useRef, useState, type ComponentRef } from "react";
import { TextInput, type TextInputProps } from "react-native";
import { radius } from "../../constants/tokens";
import { useTheme } from "../../theme/ThemeProvider";
import { KeyboardInputContext } from "../layout/keyboard-context";

export function Field(props: TextInputProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const keyboard = useContext(KeyboardInputContext);
  return (
    <TextInput
      placeholderTextColor={colors.onSurfaceVariant}
      selectionColor={colors.primary}
      {...props}
      ref={inputRef}
      onFocus={(event) => {
        setFocused(true);
        keyboard?.onInputFocus(inputRef.current);
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        keyboard?.onInputBlur();
        props.onBlur?.(event);
      }}
      style={[
        {
          backgroundColor: colors.surfaceContainerLowest,
          borderColor: focused ? colors.primary : colors.outlineVariant,
          borderWidth: focused ? 2 : 1,
          borderRadius: radius.large,
          paddingHorizontal: 16,
          paddingVertical: 12,
          color: colors.onSurface,
          fontSize: 16,
          minHeight: 56,
        },
        props.style,
      ]}
    />
  );
}
