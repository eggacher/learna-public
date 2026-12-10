/**
 * 提醒时间双列吸附滚轮选择器（时 00-23、分 00-59）与快捷选项。
 */
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Label } from "./ui/Label";
import { Row } from "./ui/Row";
import { useTheme } from "../theme/ThemeProvider";

const HOURS = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) => i.toString().padStart(2, "0"));
const ROW_HEIGHT = 40;

function WheelColumn({
  options,
  value,
  onChange,
  labelSuffix,
}: {
  options: string[];
  value: string;
  onChange: (val: string) => void;
  labelSuffix: string;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const selectedIndex = Math.max(0, options.indexOf(value));
  const [initialOffset] = useState(() => selectedIndex * ROW_HEIGHT);
  const isUserScrolling = useRef(false);

  useEffect(() => {
    const idx = options.indexOf(value);
    if (idx >= 0 && !isUserScrolling.current) {
      scroll.current?.scrollTo({ y: idx * ROW_HEIGHT, animated: false });
    }
  }, [value, options]);

  const select = (val: string) => {
    const idx = options.indexOf(val);
    if (idx >= 0) {
      scroll.current?.scrollTo({ y: idx * ROW_HEIGHT, animated: true });
      onChange(val);
    }
  };

  const handleScrollEnd = (offsetY: number) => {
    if (!isUserScrolling.current) return;
    const idx = Math.max(
      0,
      Math.min(
        options.length - 1,
        Math.round(offsetY / ROW_HEIGHT),
      ),
    );
    onChange(options[idx]);
    isUserScrolling.current = false;
  };

  return (
    <View style={{ flex: 1, height: ROW_HEIGHT * 3 }}>
      <ScrollView
        ref={scroll}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW_HEIGHT}
        decelerationRate="fast"
        bounces={false}
        contentOffset={{ x: 0, y: initialOffset }}
        contentContainerStyle={{ paddingVertical: ROW_HEIGHT }}
        onScrollBeginDrag={() => {
          isUserScrolling.current = true;
        }}
        onScrollEndDrag={(event) => {
          handleScrollEnd(event.nativeEvent.contentOffset.y);
        }}
        onMomentumScrollEnd={(event) => {
          handleScrollEnd(event.nativeEvent.contentOffset.y);
        }}
      >
        {options.map((opt) => {
          const selected = opt === value;
          return (
            <Pressable
              key={opt}
              onPress={() => select(opt)}
              accessibilityRole="button"
              accessibilityLabel={`${opt} ${labelSuffix}`}
              accessibilityState={{ selected }}
              style={{
                height: ROW_HEIGHT,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Label
                size={selected ? 20 : 15}
                bold={selected}
                muted={!selected}
              >
                {opt} {labelSuffix}
              </Label>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function TimePicker({
  value,
  onChange,
}: {
  value: string; // "HH:mm" 或 ""
  onChange: (time: string) => void;
}) {
  const { colors } = useTheme();

  // 解析当前时间，缺省时默认 19:30
  const [hour, minute] = value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? value.split(":")
    : ["19", "30"];

  const handleHourChange = (newHour: string) => {
    onChange(`${newHour}:${minute}`);
  };

  const handleMinuteChange = (newMinute: string) => {
    onChange(`${hour}:${newMinute}`);
  };

  const setOffsetFromNow = (minutesToAdd: number) => {
    const now = new Date();
    now.setMinutes(now.getMinutes() + minutesToAdd);
    const h = now.getHours().toString().padStart(2, "0");
    const m = now.getMinutes().toString().padStart(2, "0");
    onChange(`${h}:${m}`);
  };

  return (
    <View style={{ gap: 10 }}>
      {/* 快捷选项条 */}
      <Row style={{ gap: 8, flexWrap: "wrap" }}>
        {[
          { label: "+3分钟", action: () => setOffsetFromNow(3) },
          { label: "+5分钟", action: () => setOffsetFromNow(5) },
          { label: "19:00", action: () => onChange("19:00") },
          { label: "19:30", action: () => onChange("19:30") },
          { label: "20:00", action: () => onChange("20:00") },
          { label: "清除", action: () => onChange("") },
        ].map((item) => (
          <Pressable
            key={item.label}
            onPress={item.action}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            style={({ pressed }) => ({
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 16,
              backgroundColor: colors.surfaceContainerLow,
              borderWidth: 1,
              borderColor: colors.outlineVariant,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Label size={12} color={item.label === "清除" ? colors.error : colors.onSurface}>
              {item.label}
            </Label>
          </Pressable>
        ))}
      </Row>

      {/* 滚轮主体 */}
      <View
        style={{
          height: ROW_HEIGHT * 3,
          borderRadius: 18,
          overflow: "hidden",
          backgroundColor: colors.surfaceContainerLow,
          position: "relative",
        }}
      >
        {/* 中间高亮条 */}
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

        <Row style={{ flex: 1, alignItems: "center" }}>
          <WheelColumn
            options={HOURS}
            value={hour}
            onChange={handleHourChange}
            labelSuffix="时"
          />
          <Label size={18} bold muted style={{ width: 16, textAlign: "center" }}>
            :
          </Label>
          <WheelColumn
            options={MINUTES}
            value={minute}
            onChange={handleMinuteChange}
            labelSuffix="分"
          />
        </Row>
      </View>
    </View>
  );
}
