/** 输入组件通过上下文通知所属滚动容器，不直接负责键盘避让。 */
import { createContext } from "react";
import type { ComponentRef } from "react";
import type { TextInput } from "react-native";

export interface KeyboardInputContextValue {
  onInputFocus: (input: ComponentRef<typeof TextInput> | null) => void;
  onInputBlur: () => void;
}

export const KeyboardInputContext =
  createContext<KeyboardInputContextValue | null>(null);
