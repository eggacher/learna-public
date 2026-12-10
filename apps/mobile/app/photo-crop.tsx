/**
 * 裁剪页（S24 步 5）：只裁不圈——进页即有默认框，拖四角改大小；拍题收录、对话题图都先到这里。
 * 左栏是图片与裁剪框，右栏是判定说明与两个操作（照原型），裁完交回来源页继续上传。
 */
import { useCallback, useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { PhotoCropCanvas, type CroppedImage, type PhotoCropHandle } from "../components/photo-crop";
import { handOverCroppedPhoto } from "../lib/photo-crop-handoff";
import { Button } from "../components/ui/Button";
import { Label } from "../components/ui/Label";
import { Screen } from "../components/ui/Screen";
import { Panel } from "../components/ui/Panel";
import { Columns } from "../components/layout/Columns";
import { Column } from "../components/layout/Column";
import { colors } from "../theme/tokens";
import { useFormFactor } from "../theme/FormFactorProvider";

export default function PhotoCropScreen() {
  const formFactor = useFormFactor();
  const expanded = formFactor === "expanded";
  const { height: windowHeight } = useWindowDimensions();
  const compactCanvasHeight = Math.max(240, Math.min(560, windowHeight * 0.48));
  const params = useLocalSearchParams<{ uri: string }>();
  const sourceUri = typeof params.uri === "string" ? params.uri : "";

  const cropRef = useRef<PhotoCropHandle>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** 裁完即交回来源页继续上传识别 */
  const handleCropped = useCallback((image: CroppedImage) => {
    handOverCroppedPhoto({ uri: image.uri });
    router.back();
  }, []);

  const confirmCrop = useCallback(async () => {
    setBusy(true);
    try {
      await cropRef.current?.confirmCrop();
    } finally {
      setBusy(false);
    }
  }, []);

  if (!sourceUri) {
    return (
      <Screen back title="裁下这道题">
        <Panel>
          <Label color={colors.error}>缺图片参数</Label>
        </Panel>
      </Screen>
    );
  }

  return (
    <Screen
      back
      scroll={!expanded}
      title="裁下这道题"
      subtitle="双指缩放照片，拖动照片或四角调整"
      maxContentWidth={1400}
    >
      <Columns style={{ ...(expanded ? { flex: 1 } : {}), width: "100%", minHeight: 0 }}>
        <Column weight={1.5} style={{ minHeight: 0 }}>
          {/* 原生纵向滚动容器不提供剩余高度，明确画布高度才能防止图片被操作区覆盖。 */}
          <Panel style={{ ...(expanded ? { flex: 1 } : {}), padding: 12, minHeight: 0 }}>
            <View
              testID="photo-crop-canvas"
              style={expanded ? { flex: 1, minHeight: 0 } : { height: compactCanvasHeight }}
            >
              <PhotoCropCanvas
                ref={cropRef}
                imageUri={sourceUri}
                cropping
                allowPhotoZoom
                onCropped={handleCropped}
                onCropError={setError}
              />
            </View>
          </Panel>
        </Column>
        <Column weight={1}>
          <Panel style={{ ...(expanded ? { flex: 1 } : {}), gap: 14, minHeight: 0 }}>
            <Label size={22} bold>
              就裁这块？
            </Label>
            <Label muted style={{ lineHeight: 26 }}>
              双指放大照片查看细节，拖动照片或四角调整范围。确认后只上传框内的部分。
            </Label>
            {!!error && (
              <Label size={12} color={colors.error}>
                {error}
              </Label>
            )}
            <View style={{ ...(expanded ? { marginTop: "auto" } : {}), gap: 12 }}>
              <Button
                title="还原照片和裁剪框"
                secondary
                disabled={busy}
                onPress={() => cropRef.current?.resetCrop()}
              />
              <Button
                title="取消"
                secondary
                disabled={busy}
                onPress={() => router.back()}
              />
              <Button
                title={busy ? "处理中…" : "✓ 就裁这块"}
                disabled={busy}
                onPress={() => void confirmCrop()}
              />
            </View>
          </Panel>
        </Column>
      </Columns>
    </Screen>
  );
}
