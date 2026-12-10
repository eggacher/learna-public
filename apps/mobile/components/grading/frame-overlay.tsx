/**
 * 题框图层：把服务端返回的题框画在**处理图**上（坐标是这张图的百分比）。
 * 调整只作用于已有框——拖动/缩放后由父组件确认，才真正发起重检。
 */
import { useEffect, useState } from "react";
import { Image, Pressable, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { useFrameGestures } from "./use-frame-gestures";
import type { GradingBox, GradingFrameView } from "@learna/contracts";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { useTheme } from "../../theme/ThemeProvider";
import { colors as semanticColors } from "../../theme/tokens";

/** 判定到描边颜色：只有主题里真有的键，避免取到 undefined 导致框看不见。 */
const RESULT_COLOR_KEY = {
  WRONG: "error",
  UNDETERMINED: "outline",
  PENDING: "outlineVariant",
} as const;

export function FrameOverlay({
  imageUrl,
  frames,
  selectedId,
  draft,
  onDraftChange,
  onSelect,
  selectionDisabled,
  onReloadImage,
}: {
  imageUrl: string;
  frames: GradingFrameView[];
  selectedId: string | null;
  onSelect: (frameId: string) => void;
  selectionDisabled: boolean;
  onReloadImage: () => void;
  /** 调整中的草稿框；为空表示只看不改。 */
  draft: GradingBox | null;
  onDraftChange: (box: GradingBox) => void;
}) {
  const { colors } = useTheme();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [imageSize, setImageSize] = useState<{
    uri: string;
    width: number;
    height: number;
  } | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    // getSize 的回调在 Web 和原生形态一致；Web onLoad 不保证含 nativeEvent.source。
    Image.getSize(
      imageUrl,
      (width, height) => {
        if (current && width > 0 && height > 0) {
          setImageSize({ uri: imageUrl, width, height });
          setFailedUri(null);
        }
      },
      () => {
        if (current) {
          setFailedUri(imageUrl);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [imageUrl]);
  const ratio =
    imageSize?.uri === imageUrl ? imageSize.width / imageSize.height : null;
  const box = draft;
  const { drag, resize, draftStyle } = useFrameGestures(
    box,
    size,
    onDraftChange,
  );

  return (
    <View
      style={{
        width: "100%",
        aspectRatio: ratio ?? 3 / 4,
        borderRadius: 18,
        overflow: "hidden",
      }}
      onLayout={(event) => setSize(event.nativeEvent.layout)}
    >
      <Image
        source={{ uri: imageUrl }}
        style={{ width: "100%", height: "100%" }}
        resizeMode="contain"
        onError={() => setFailedUri(imageUrl)}
      />
      {failedUri === imageUrl && (
        <View style={{ position: "absolute", top: 12, left: 12, right: 12 }}>
          <Label muted>图片暂时加载失败，仍可用下方题号查看。</Label>
          <Button secondary title="重新加载图片" onPress={onReloadImage} />
        </View>
      )}
      {ratio &&
        failedUri !== imageUrl &&
        frames.flatMap((frame, index) => (frame.contentRegions?.regions ?? [frame.bbox]).map((region, regionIndex) => {
          const color = frame.result === "CORRECT"
            ? semanticColors.success
            : colors[RESULT_COLOR_KEY[frame.result] ?? "outline"];
          const selected = frame.frameId === selectedId;
          return (
            <Pressable
              key={`${frame.frameId}:${regionIndex}`}
              accessibilityRole="button"
              accessibilityLabel={`题框 ${index + 1}：${frame.result}`}
              accessibilityState={{ selected, disabled: selectionDisabled }}
              aria-selected={selected}
              aria-disabled={selectionDisabled}
              disabled={selectionDisabled}
              onPress={() => onSelect(frame.frameId)}
              style={{
                position: "absolute",
                left: `${region.x}%`,
                top: `${region.y}%`,
                width: `${region.width}%`,
                height: `${region.height}%`,
                borderWidth: selected ? 3 : 2,
                backgroundColor: selected
                  ? "rgba(128,128,128,0.12)"
                  : "transparent",
                borderColor: color,
                borderRadius: 8,
              }}
            >
              <View
                style={{
                  position: "absolute",
                  left: 2,
                  top: -14,
                  backgroundColor: color,
                  borderRadius: 4,
                  paddingHorizontal: 4,
                }}
              >
                <Label size={10} color={colors.surface}>{`${index + 1}`}</Label>
              </View>
            </Pressable>
          );
        }))}
      {box && ratio && failedUri !== imageUrl && (
        <GestureDetector gesture={drag}>
          <Animated.View
            accessibilityLabel="正在调整的题框"
            style={[
              {
                position: "absolute",
                borderWidth: 3,
                borderColor: colors.primary,
                borderRadius: 10,
                backgroundColor: "rgba(0,0,0,0.05)",
              },
              draftStyle,
            ]}
          >
            <GestureDetector gesture={resize}>
              <View
                accessibilityLabel="拖这里调整题框大小"
                style={{
                  position: "absolute",
                  right: -10,
                  bottom: -10,
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: colors.primary,
                }}
              />
            </GestureDetector>
          </Animated.View>
        </GestureDetector>
      )}
    </View>
  );
}
