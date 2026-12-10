/** 统一压缩键盘遮挡区并将聚焦输入框滚入可视范围。 */
import React, { useRef, type ComponentRef } from "react";
import {
  KeyboardAvoidingView,
  ScrollView,
  type ScrollViewProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardInputContext } from "./keyboard-context";
import { useKeyboardVisibleInput } from "./useKeyboardVisibleInput";

interface KeyboardScrollViewProps extends ScrollViewProps {
  footer?: React.ReactNode;
}

export function KeyboardScrollView({
  children,
  onScroll,
  footer,
  ...props
}: KeyboardScrollViewProps) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardVisibleInput(scrollRef);
  // 容器位于顶部安全区内；补回屏幕坐标偏移，避免操作栏底部被键盘盖住。
  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={insets.top}
      style={{ flex: 1, minHeight: 0 }}
    >
      <KeyboardInputContext.Provider value={keyboard}>
        <ScrollView
          {...props}
          ref={scrollRef}
          keyboardShouldPersistTaps={
            props.keyboardShouldPersistTaps ?? "handled"
          }
          scrollEventThrottle={16}
          onScroll={(event) => {
            keyboard.onScroll(event);
            onScroll?.(event);
          }}
        >
          {children}
        </ScrollView>
        {footer}
      </KeyboardInputContext.Provider>
    </KeyboardAvoidingView>
  );
}
