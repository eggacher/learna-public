/** 题框拖动与缩放：UI 线程只做 worklet 计算，React 状态更新切回 JS。 */
import { Gesture } from "react-native-gesture-handler";
import {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import type { GradingBox } from "@learna/contracts";

export function useFrameGestures(
  box: GradingBox | null,
  size: { width: number; height: number },
  onDraftChange: (box: GradingBox) => void,
) {
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const startW = useSharedValue(0);
  const startH = useSharedValue(0);

  const drag = Gesture.Pan()
    .enabled(Boolean(box))
    .onBegin(() => {
      startX.value = size.width * ((box?.x ?? 0) / 100);
      startY.value = size.height * ((box?.y ?? 0) / 100);
    })
    .onUpdate((event) => {
      if (!box || !size.width || !size.height) {
        return;
      }
      const nextX = clamp(
        startX.value + event.translationX,
        0,
        size.width * (1 - box.width / 100),
      );
      const nextY = clamp(
        startY.value + event.translationY,
        0,
        size.height * (1 - box.height / 100),
      );
      runOnJS(onDraftChange)({
        ...box,
        x: round1((nextX / size.width) * 100),
        y: round1((nextY / size.height) * 100),
      });
    });

  const resize = Gesture.Pan()
    .enabled(Boolean(box))
    .onBegin(() => {
      startW.value = size.width * ((box?.width ?? 0) / 100);
      startH.value = size.height * ((box?.height ?? 0) / 100);
    })
    .onUpdate((event) => {
      if (!box || !size.width || !size.height) {
        return;
      }
      const maxW = size.width - pct(box.x, size.width);
      const maxH = size.height - pct(box.y, size.height);
      const nextW = clamp(
        startW.value + event.translationX,
        Math.min(12, maxW),
        maxW,
      );
      const nextH = clamp(
        startH.value + event.translationY,
        Math.min(12, maxH),
        maxH,
      );
      runOnJS(onDraftChange)({
        ...box,
        width: round1((nextW / size.width) * 100),
        height: round1((nextH / size.height) * 100),
      });
    });

  const draftStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: pct(box?.x ?? 0, size.width) },
      { translateY: pct(box?.y ?? 0, size.height) },
    ],
    width: pct(box?.width ?? 0, size.width),
    height: pct(box?.height ?? 0, size.height),
  }));

  return { drag, resize, draftStyle };
}

// 动画样式和手势回调在 UI 线程执行，所调用的纯计算也必须编译为 worklet。
function pct(value: number, total: number): number {
  "worklet";
  return total ? (value / 100) * total : 0;
}

function clamp(value: number, min: number, max: number): number {
  "worklet";
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  "worklet";
  return Math.round(value * 10) / 10;
}
