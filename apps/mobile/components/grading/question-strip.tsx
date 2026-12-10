/** 横向题号导航：和图层共用 frameId，选中项滚入视口，不触发任何批改请求。 */
import { useCallback, useEffect, useRef, type ComponentRef } from "react";
import { Pressable, ScrollView, type LayoutRectangle } from "react-native";
import type { GradingFrameView } from "@learna/contracts";
import { Label } from "../ui/Label";
import { useTheme } from "../../theme/ThemeProvider";
import { RESULT_LABEL } from "./frame-card";

export function QuestionStrip({
  frames,
  selectedId,
  disabled,
  onSelect,
}: {
  frames: GradingFrameView[];
  selectedId: string | null;
  disabled: boolean;
  onSelect: (frameId: string) => void;
}) {
  const { colors } = useTheme();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const positions = useRef(new Map<string, LayoutRectangle>());
  const reveal = useCallback((frameId: string) => {
    const layout = positions.current.get(frameId);
    if (layout) {
      scroll.current?.scrollTo({
        x: Math.max(0, layout.x - 12),
        animated: true,
      });
    }
  }, []);
  useEffect(() => {
    if (selectedId) {
      reveal(selectedId);
    }
  }, [selectedId, reveal]);

  return (
    <ScrollView
      ref={scroll}
      horizontal
      accessibilityLabel="题号导航"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
    >
      {frames.map((frame, index) => {
        const selected = frame.frameId === selectedId;
        // 需订正的题给红底红边，与正确/待确认一眼区分；选中态只加粗边框。
        const wrong = frame.result === "WRONG";
        return (
          <Pressable
            key={frame.frameId}
            accessibilityRole="button"
            accessibilityLabel={`选择第 ${index + 1} 题`}
            accessibilityState={{ selected, disabled }}
            aria-selected={selected}
            aria-disabled={disabled}
            disabled={disabled}
            onLayout={({ nativeEvent }) => {
              positions.current.set(frame.frameId, nativeEvent.layout);
              if (selected) {
                reveal(frame.frameId);
              }
            }}
            onPress={() => onSelect(frame.frameId)}
            style={{
              minWidth: 68,
              minHeight: 60,
              paddingHorizontal: 12,
              paddingVertical: 6,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 12,
              borderWidth: selected ? 2 : 1,
              borderColor: wrong
                ? colors.error
                : selected
                  ? colors.primary
                  : colors.outlineVariant,
              backgroundColor: wrong
                ? colors.errorContainer
                : selected
                  ? colors.primaryContainer
                  : colors.surface,
              opacity: disabled ? 0.5 : 1,
            }}
          >
            <Label bold size={17}>
              {index + 1}
            </Label>
            <Label
              size={11}
              bold={wrong}
              color={wrong ? colors.error : undefined}
            >
              {frame.appealStatus === "APPEALING"
                ? "重判中"
                : RESULT_LABEL[frame.result]}
            </Label>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
