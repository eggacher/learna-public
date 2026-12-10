/** 以吸附滚轮选择 10–30 分钟，中间一行是当前选值。 */
import { useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Label } from "./ui/Label";
import { useTheme } from "../theme/ThemeProvider";

const MINUTES = Array.from({ length: 21 }, (_, index) => index + 10);
const ROW_HEIGHT = 40;

export function MinutePicker({
  value,
  onChange,
}: {
  value: number;
  onChange: (minutes: number) => void;
}) {
  const { colors } = useTheme();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [initialOffset] = useState(() => (value - 10) * ROW_HEIGHT);
  const selectMinute = (minutes: number) => {
    const next = Math.max(10, Math.min(30, minutes));
    scroll.current?.scrollTo({ y: (next - 10) * ROW_HEIGHT, animated: true });
    onChange(next);
  };

  return (
    <View
      style={{
        height: ROW_HEIGHT * 3,
        borderRadius: 18,
        overflow: "hidden",
        backgroundColor: colors.surfaceContainerLow,
      }}
    >
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: ROW_HEIGHT,
          left: 12,
          right: 12,
          height: ROW_HEIGHT,
          borderRadius: 10,
          backgroundColor: colors.surfaceContainerHighest,
        }}
      />
      <ScrollView
        ref={scroll}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW_HEIGHT}
        decelerationRate="fast"
        bounces={false}
        contentOffset={{ x: 0, y: initialOffset }}
        contentContainerStyle={{ paddingVertical: ROW_HEIGHT }}
        onLayout={() =>
          scroll.current?.scrollTo({
            y: initialOffset,
            animated: false,
          })
        }
        onScroll={(event) => {
          const index = Math.max(
            0,
            Math.min(
              20,
              Math.round(event.nativeEvent.contentOffset.y / ROW_HEIGHT),
            ),
          );
          onChange(MINUTES[index]);
        }}
        scrollEventThrottle={32}
      >
        {MINUTES.map((minutes) => (
          <Pressable
            key={minutes}
            onPress={() => selectMinute(minutes)}
            accessibilityRole="button"
            accessibilityLabel={minutes + " 分钟"}
            accessibilityState={{ selected: minutes === value }}
            style={{
              height: ROW_HEIGHT,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Label
              size={minutes === value ? 20 : 15}
              bold={minutes === value}
              muted={minutes !== value}
            >
              {minutes} 分钟
            </Label>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
