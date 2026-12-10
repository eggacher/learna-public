/** 键盘遮挡时把已聚焦输入框滚进容器；计时器在卸载时清理。 */
import {
  useCallback,
  useEffect,
  useRef,
  type ComponentRef,
  type RefObject,
} from "react";
import {
  Keyboard,
  ScrollView,
  TextInput,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

const BOTTOM_MARGIN = 12;
const LAYOUT_SETTLE_MS = 120;

export function useKeyboardVisibleInput(
  scrollRef: RefObject<ComponentRef<typeof ScrollView> | null>,
) {
  const inputRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const offsetRef = useRef(0);
  const keyboardTopRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollFocusedIntoView = useCallback(() => {
    const input = inputRef.current;
    const scrollView = scrollRef.current;
    if (!input || !scrollView || keyboardTopRef.current === null) {
      return;
    }
    input.measureInWindow((_x, inputY, _width, inputHeight) => {
      scrollView.measureInWindow((_left, scrollY, _width, scrollHeight) => {
        const keyboardTop = keyboardTopRef.current;
        if (keyboardTop === null || inputRef.current !== input) {
          return;
        }
        // 键盘高度可能不包含手势条，使用屏幕顶边坐标而非高度计算可视底边。
        const visibleBottom =
          Math.min(scrollY + scrollHeight, keyboardTop) - BOTTOM_MARGIN;
        const overshoot = inputY + inputHeight - visibleBottom;
        if (overshoot > 0) {
          scrollView.scrollTo({
            y: offsetRef.current + overshoot,
            animated: true,
          });
        }
      });
    });
  }, [scrollRef]);

  const scheduleScroll = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    // 等键盘与避让容器完成布局后再测量，避免读到压缩前的尺寸。
    timerRef.current = setTimeout(scrollFocusedIntoView, LAYOUT_SETTLE_MS);
  }, [scrollFocusedIntoView]);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      keyboardTopRef.current = event.endCoordinates.screenY;
      scheduleScroll();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTopRef.current = null;
    });
    return () => {
      show.remove();
      hide.remove();
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, [scheduleScroll]);

  return {
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      offsetRef.current = event.nativeEvent.contentOffset.y;
    },
    onInputFocus: (input: ComponentRef<typeof TextInput> | null) => {
      inputRef.current = input;
      if (keyboardTopRef.current !== null) {
        scheduleScroll();
      }
    },
    onInputBlur: () => {
      inputRef.current = null;
    },
  };
}
