/**
 * 断网全局提示（AC-055）：api 层广播 network-lost 时顶部弹出「网络丢失了」，
 * 点击或 5 秒后自动收起；期间发起的请求不会显示成功态（由调用方以异常为准）。
 */
import React, { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { onApiEvent } from "./api";
import { Icon } from "../components/ui/Icon";
import { Label } from "../components/ui/Label";
import { useTheme } from "../theme/ThemeProvider";

const AUTO_DISMISS_MS = 5000;

export function NetworkNotice() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    return onApiEvent((event) => {
      if (event.type === "network-lost") {
        setVisible(true);
      }
    });
  }, []);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setVisible(false), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  if (!visible) return null;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 999,
        alignItems: "center",
        paddingTop: insets.top + 10,
      }}
    >
      <Pressable
        accessibilityRole="alert"
        accessibilityLabel="网络丢失了"
        onPress={() => setVisible(false)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          backgroundColor: colors.errorContainer,
          borderRadius: 999,
          paddingHorizontal: 16,
          paddingVertical: 10,
          opacity: pressed ? 0.75 : 1,
        })}
      >
        <Icon name="cloud-offline" size={16} color={colors.onErrorContainer} />
        <Label size={13} color={colors.onErrorContainer}>
          网络丢失了
        </Label>
      </Pressable>
    </View>
  );
}
