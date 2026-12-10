/** 自制横向滑杆：从当前预计用时相对拖动，松手提交实际手势值。 */
import { useLayoutEffect, useMemo, useState } from "react";
import { PanResponder, View } from "react-native";
import { radius } from "../constants/tokens";
import { useTheme } from "../theme/ThemeProvider";

const THUMB = 24;

interface SliderInputs {
  usable: number;
  min: number;
  max: number;
  value: number;
  disabled: boolean;
  onChange: (minutes: number) => void;
  onCommit: (minutes: number) => void;
}

/** 手势对象始终稳定；其输入只在 React 提交后更新，拖动状态由事件维护。 */
function createSliderGesture() {
  const inputs: SliderInputs = {
    usable: 1,
    min: 10,
    max: 30,
    value: 20,
    disabled: true,
    onChange: () => {},
    onCommit: () => {},
  };
  const drag = { startX: 0, startValue: 20, latestValue: 20 };
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => !inputs.disabled,
    onMoveShouldSetPanResponder: () => !inputs.disabled,
    onPanResponderGrant: (event) => {
      drag.startX = event.nativeEvent.pageX;
      drag.startValue = inputs.value;
      drag.latestValue = inputs.value;
    },
    onPanResponderMove: (event) => {
      // 以按下时的值为基准计算偏移，兼容 Android 无 locationX 的场景。
      const delta = ((event.nativeEvent.pageX - drag.startX) / inputs.usable) * (inputs.max - inputs.min);
      drag.latestValue = Math.round(Math.min(inputs.max, Math.max(inputs.min, drag.startValue + delta)));
      inputs.onChange(drag.latestValue);
    },
    // 不依赖父组件已经重新渲染：快速松手也要提交最后一次手势值。
    onPanResponderRelease: () => inputs.onCommit(drag.latestValue),
    onPanResponderTerminate: () => inputs.onCommit(drag.latestValue),
  });
  return { inputs, responder };
}

export function MinuteSlider({
  value,
  min = 10,
  max = 30,
  disabled = false,
  onChange,
  onCommit,
}: {
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  /** 拖动中实时回调（仅本地态，未提交）；松手触发 onCommit。 */
  onChange: (minutes: number) => void;
  onCommit: (minutes: number) => void;
}) {
  const { colors } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);
  const gesture = useMemo(() => createSliderGesture(), []);
  useLayoutEffect(() => {
    Object.assign(gesture.inputs, {
      usable: Math.max(1, trackWidth - THUMB),
      min,
      max,
      value,
      disabled,
      onChange,
      onCommit,
    });
  }, [gesture, trackWidth, min, max, value, disabled, onChange, onCommit]);
  const usable = Math.max(1, trackWidth - THUMB);
  const progress = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel={`预计用时 ${value} 分钟，范围 ${min} 到 ${max} 分钟，左右拖动调整`}
      accessibilityValue={{ min, max, now: value }}
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      style={{ alignSelf: "stretch", paddingVertical: 10, justifyContent: "center", opacity: disabled ? 0.5 : 1 }}
      {...gesture.responder.panHandlers}
    >
      <View
        style={{
          height: 10,
          borderRadius: radius.full,
          backgroundColor: colors.surfaceContainerHighest,
          overflow: "hidden",
        }}
      >
        {/* 填充末端对齐拇指中心：拇指行程是 trackWidth - THUMB，百分比填充会在两端与拇指脱节 */}
        <View
          style={{
            height: "100%",
            width: Math.max(0, usable * progress + THUMB / 2),
            borderRadius: radius.full,
            backgroundColor: colors.primary,
          }}
        />
      </View>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: usable * progress,
          width: THUMB,
          height: THUMB,
          borderRadius: THUMB / 2,
          backgroundColor: colors.surface,
          borderWidth: 2,
          borderColor: colors.primary,
        }}
      />
    </View>
  );
}
