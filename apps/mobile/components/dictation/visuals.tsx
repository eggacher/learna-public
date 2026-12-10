/**
 * 听写页的视觉小组件（S24 步 8）：勾选点、声波、倒计时、分段选择与照片字节转换。
 * 只放纯视觉/工具，不含业务流程；页面按状态组合它们。
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors as palette } from "../../theme/tokens";

/** 勾选点：词表勾选用，直径 22 保证平板上点得准。 */
export function CheckDot({ checked }: { checked: boolean }) {
  return (
    <View
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        borderWidth: 2,
        borderColor: checked ? palette.accent : palette.border,
        backgroundColor: checked ? palette.accent : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked ? (
        <Text style={{ color: "#FFFFFF", fontSize: 13, lineHeight: 16, fontWeight: "700" }}>✓</Text>
      ) : null}
    </View>
  );
}

/**
 * 声波动画：bars 在播报中按相位循环起伏。
 * 用 scaleY 动画而非改高度，避免每帧触发布局。
 */
export function useWaveBars(active: boolean) {
  const [bars] = useState(() => [0, 1, 2, 3, 4, 5, 6].map(() => new Animated.Value(0.3)));
  useEffect(() => {
    if (!active) {
      bars.forEach((bar) => bar.stopAnimation());
      return;
    }
    const loops = bars.map((bar, position) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(position * 110),
          Animated.timing(bar, {
            toValue: 1,
            duration: 320,
            useNativeDriver: true,
            easing: Easing.inOut(Easing.quad),
          }),
          Animated.timing(bar, {
            toValue: 0.3,
            duration: 320,
            useNativeDriver: true,
            easing: Easing.inOut(Easing.quad),
          }),
        ]),
      ),
    );
    loops.forEach((loop) => loop.start());
    return () => {
      loops.forEach((loop) => loop.stop());
    };
  }, [active, bars]);
  return bars.map((value) => ({
    value,
    style: { transform: [{ scaleY: value }] },
  }));
}

export function WaveRow({
  bars,
  height,
  color,
}: {
  bars: ReturnType<typeof useWaveBars>;
  height: number;
  color: string;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height }}>
      {bars.map((bar, position) => (
        <Animated.View
          key={position}
          style={[
            { width: 6, marginHorizontal: 5, borderRadius: 3, height, backgroundColor: color },
            bar.style,
          ]}
        />
      ))}
    </View>
  );
}

/** 倒计时 3-2-1-✏️：onEnd 用 ref 承接，避免 900ms 定时器闭包过期。 */
export function CountdownView({ onEnd }: { onEnd: () => void }) {
  const [count, setCount] = useState(3);
  const [scale] = useState(() => new Animated.Value(1));
  const onEndRef = useRef(onEnd);
  useLayoutEffect(() => {
    onEndRef.current = onEnd;
  }, [onEnd]);
  useEffect(() => {
    if (count === 0) {
      onEndRef.current();
      return;
    }
    scale.setValue(0.4);
    Animated.timing(scale, {
      toValue: 1,
      duration: 700,
      useNativeDriver: true,
      easing: Easing.out(Easing.back(2)),
    }).start();
    const timer = setTimeout(() => setCount((value) => value - 1), 900);
    return () => clearTimeout(timer);
  }, [count, scale]);
  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: palette.background, alignItems: "center", justifyContent: "center" }}
    >
      <Animated.Text style={{ fontSize: 130, fontWeight: "800", color: palette.accent, transform: [{ scale }] }}>
        {count > 0 ? count : "✏️"}
      </Animated.Text>
      <Text style={{ fontSize: 15, color: palette.secondaryText, marginTop: 20 }}>准备好纸和笔</Text>
    </SafeAreaView>
  );
}

/** 分段选择（播报方式/顺序）：选项少时分段比下拉更快点。 */
export function SegmentedRow<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { label: string; value: T }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 13, fontWeight: "700", color: palette.ink }}>{label}</Text>
      <View style={{ flexDirection: "row", gap: 10 }}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityState={{ selected }}
              onPress={() => onChange(option.value)}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: selected ? palette.ink : palette.border,
                backgroundColor: selected ? palette.background : palette.card,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: 8,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: selected ? "700" : "400",
                  color: selected ? palette.ink : palette.secondaryText,
                }}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** base64 → 字节（与 task/photo 同实现：RN 环境有 atob）。 */
export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let position = 0; position < binary.length; position += 1) {
      bytes[position] = binary.charCodeAt(position);
    }
    return bytes;
  }
  throw new Error("当前环境不支持照片编码");
}
