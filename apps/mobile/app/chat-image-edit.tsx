/**
 * 聊天发图的编辑页：圈选重点 / 裁剪题目区域，完成后上传并回聊天页配文字发送。
 *
 * 交互口径（对齐拍照搜题类 App）：
 * - 右上角「圈选」「裁剪」两个模式，各自确认后立即作用到底图，可反复交替；
 * - 圈选：手指画红色粗线圈，撤销/清空后可重画，确认时把笔迹烧进图片（view-shot 按显示分辨率截图）；
 * - 裁剪：画布与四角把手由共用组件 PhotoCropCanvas 承担（默认框内缩 8%），
 *   本页只负责按模式切换与处理裁剪结果；确认时按原图分辨率裁切；
 * - 底部「完成」：prepareUpload 压缩 → 上传 → handOverChatImage 交接 → 回聊天页配文字发送。
 *
 * 手势统一走 gesture-handler（与题框图层 grading/frame-overlay 同范式）：
 * 圈选手势经 frameGesture 挂到显示矩形上，worklet 内用 runOnJS 回 JS 更新状态。
 */
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { Image, View } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import { runOnJS, useSharedValue } from "react-native-reanimated";
import { captureRef } from "react-native-view-shot";
import { router, useLocalSearchParams } from "expo-router";
import { uploadTutorImage } from "../lib/tutor-api";
import { prepareUpload } from "../lib/compress-image";
import { describeApiError } from "../lib/api";
import { handOverChatImage } from "../lib/chat-image-pick";
import { PhotoCropCanvas, type CroppedImage, type PhotoCropHandle } from "../components/photo-crop";
import { Button } from "../components/ui/Button";
import { Label } from "../components/ui/Label";
import { Row } from "../components/ui/Row";
import { Screen } from "../components/ui/Screen";
import { Panel } from "../components/ui/Panel";
import { Columns } from "../components/layout/Columns";
import { Column } from "../components/layout/Column";
import { colors } from "../theme/tokens";

/** 圈选笔迹样式：实色红、够粗，模型看图时也清晰可见。 */
const STROKE_COLOR = "#FF3B30";
const STROKE_WIDTH = 5;
/** 采点最小间距（画布坐标）：太密只会堆出一堆重叠小圆点。 */
const MIN_POINT_DISTANCE = 3;

interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}
interface Stroke {
  points: Point[];
}
type Mode = "view" | "draw" | "crop";

export default function ChatImageEditScreen() {
  const params = useLocalSearchParams<{ uri: string; childId: string }>();
  const sourceUri = typeof params.uri === "string" ? params.uri : "";
  const childId = typeof params.childId === "string" ? params.childId : "";

  const [imageUri, setImageUri] = useState(sourceUri);
  /** 原图像素尺寸：烧笔迹截图前的就绪判断与完成按钮的可用性 */
  const [imageSize, setImageSize] = useState<Size>({ width: 0, height: 0 });

  const [mode, setMode] = useState<Mode>("view");
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** 圈选进行中的笔画：只活在 worklet 线程，JS 侧通过 strokes state 镜像渲染 */
  const draftPoints = useSharedValue<Point[] | null>(null);
  /** 被 captureRef 截图的一层（显示矩形）：尺寸 = 显示矩形，含底图与笔迹 */
  const shotRef = useRef<ComponentRef<typeof View> | null>(null);
  const cropRef = useRef<PhotoCropHandle>(null);

  useEffect(() => {
    Image.getSize(
      sourceUri,
      (width, height) => setImageSize({ width, height }),
      () => setError("图片读不出来"),
    );
  }, [sourceUri]);

  /** 把当前底图 + 笔迹烧成一张新图。不传 width/height：拿到的是渲染缓冲原生像素
   * （显示矩形尺寸 × 屏幕密度，约千像素宽），给模型看题足够清晰；
   * 强行放大到原图分辨率只会让底层图被插值拉糊（原生实现是先绘后缩）。*/
  const bakeStrokes = useCallback(async (): Promise<string | null> => {
    if (!shotRef.current || !imageSize.width) return null;
    return captureRef(shotRef.current, {
      format: "png",
      quality: 1,
      result: "tmpfile",
    });
  }, [imageSize]);

  const confirmStrokes = useCallback(async () => {
    if (strokes.length === 0) {
      setMode("view");
      return;
    }
    setBusy(true);
    try {
      const baked = await bakeStrokes();
      if (baked) {
        setImageUri(baked);
        Image.getSize(
          baked,
          (width, height) => setImageSize({ width, height }),
          () => {},
        );
      }
      setStrokes([]);
      setMode("view");
    } finally {
      setBusy(false);
    }
  }, [strokes.length, bakeStrokes]);

  /** 裁剪完成（共用画布回调）：换底图、同步像素尺寸、清笔迹回看图态，之后还能再圈再裁 */
  const handleCroppedImage = useCallback((image: CroppedImage) => {
    setImageUri(image.uri);
    setImageSize({ width: image.width, height: image.height });
    setStrokes([]);
    setMode("view");
  }, []);

  const finish = useCallback(async () => {
    setError("");
    setBusy(true);
    try {
      const ready = await prepareUpload(imageUri);
      const uploaded = await uploadTutorImage(childId, ready);
      handOverChatImage({ imageId: uploaded.imageId, uri: imageUri });
      router.back();
    } catch (e) {
      setError(describeApiError(e));
      setBusy(false);
    }
  }, [childId, imageUri]);

  /** JS 侧只做两件事：起一笔、往末笔追加一点（渲染镜像，笔画本体在 worklet） */
  const beginStrokeOnJs = useCallback((x: number, y: number) => {
    setStrokes((current) => [...current, { points: [{ x, y }] }]);
  }, []);

  const appendPointOnJs = useCallback((x: number, y: number) => {
    setStrokes((current) => {
      if (current.length === 0) return current;
      const last = current[current.length - 1];
      last.points.push({ x, y });
      return [...current];
    });
  }, []);

  const drawGesture = Gesture.Pan()
    .enabled(mode === "draw")
    .onBegin((event) => {
      draftPoints.value = [{ x: event.x, y: event.y }];
      runOnJS(beginStrokeOnJs)(event.x, event.y);
    })
    .onUpdate((event) => {
      const points = draftPoints.value;
      if (!points) return;
      const last = points[points.length - 1];
      const dx = event.x - last.x;
      const dy = event.y - last.y;
      if (dx * dx + dy * dy < MIN_POINT_DISTANCE * MIN_POINT_DISTANCE) return;
      points.push({ x: event.x, y: event.y });
      draftPoints.value = points;
      runOnJS(appendPointOnJs)(event.x, event.y);
    })
    .onFinalize(() => {
      draftPoints.value = null;
    });

  /** 裁剪确认（共用画布执行裁切）：busy 由本页管，按钮要跟着禁用 */
  const confirmCrop = useCallback(async () => {
    setBusy(true);
    try {
      await cropRef.current?.confirmCrop();
    } finally {
      setBusy(false);
    }
  }, []);

  if (!sourceUri || !childId) {
    return (
      <Screen back title="编辑图片">
        <Panel>
          <Label color={colors.error}>{error || "缺图片参数"}</Label>
        </Panel>
      </Screen>
    );
  }

  const drawing = mode === "draw";
  const cropping = mode === "crop";

  return (
    <Screen
      back
      scroll={false}
      title="编辑图片"
      subtitle="圈选重点 / 裁剪题目区域"
      maxContentWidth={1400}
    >
      <Columns style={{ flex: 1, width: "100%", minHeight: 0 }}>
        <Column weight={1.5} style={{ minHeight: 0 }}>
          <Panel style={{ flex: 1, padding: 12, minHeight: 0 }}>
            {/* 圈选手势经 frameGesture 挂在显示矩形上；烧笔迹截图的 View 引用经 frameViewRef 带出 */}
            <View style={{ flex: 1, minHeight: 300 }}>
              <PhotoCropCanvas
                ref={cropRef}
                imageUri={imageUri}
                cropping={cropping}
                onCropped={handleCroppedImage}
                onCropError={setError}
                frameContent={strokes.map((stroke, index) => (
                  <StrokeLines key={index} stroke={stroke} />
                ))}
                frameViewRef={shotRef}
                frameGesture={drawGesture}
              />
            </View>
          </Panel>
        </Column>
        <Column weight={1}>
          <Panel style={{ flex: 1, gap: 16, minHeight: 0 }}>
            <Label size={22} bold>
              发图前，圈一圈、裁一裁
            </Label>
            <Label muted style={{ lineHeight: 26 }}>
              圈出卡住的地方，或者只裁下这一题，小书童更容易看懂。两种可以反复交替。
            </Label>

            <Row style={{ gap: 10 }}>
              <Button
                title="圈选"
                secondary={!drawing}
                icon="pencil-outline"
                onPress={() => setMode(drawing ? "view" : "draw")}
              />
              <Button
                title="裁剪"
                secondary={!cropping}
                icon="crop-outline"
                onPress={() => setMode(cropping ? "view" : "crop")}
              />
            </Row>

            {drawing ? (
              <Row style={{ gap: 10 }}>
                <Button
                  title="撤销一笔"
                  secondary
                  disabled={strokes.length === 0}
                  onPress={() => setStrokes((current) => current.slice(0, -1))}
                />
                <Button
                  title="清空"
                  secondary
                  disabled={strokes.length === 0}
                  onPress={() => setStrokes([])}
                />
              </Row>
            ) : null}

            {!!error && (
              <Label size={12} color={colors.error}>
                {error}
              </Label>
            )}

            <View style={{ marginTop: "auto", gap: 12 }}>
              {drawing ? (
                <Button
                  title={busy ? "处理中…" : "✓ 就这样圈"}
                  disabled={busy}
                  onPress={confirmStrokes}
                />
              ) : cropping ? (
                <Button
                  title={busy ? "处理中…" : "✓ 就裁这块"}
                  disabled={busy}
                  onPress={() => void confirmCrop()}
                />
              ) : (
                <Button
                  title="完成，回到对话"
                  disabled={busy || !imageSize.width}
                  onPress={finish}
                />
              )}
              <Button
                title="取消"
                secondary
                disabled={busy}
                onPress={() => (mode === "view" ? router.back() : setMode("view"))}
              />
            </View>
          </Panel>
        </Column>
      </Columns>
    </Screen>
  );
}

/** 一条笔画 = 折线：相邻两点渲染一根旋转线段 + 关键点小圆，视觉上是连续粗线 */
function StrokeLines({ stroke }: { stroke: Stroke }) {
  const segments = [];
  const points = stroke.points;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const next = points[i];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.5) continue;
    const angle = `${Math.atan2(dy, dx)}rad`;
    segments.push(
      <View
        key={`s${i}`}
        style={{
          position: "absolute",
          left: prev.x,
          top: prev.y - STROKE_WIDTH / 2,
          width: length,
          height: STROKE_WIDTH,
          borderRadius: STROKE_WIDTH / 2,
          backgroundColor: STROKE_COLOR,
          transform: [{ rotate: angle }],
        }}
      />,
    );
  }
  const dots = points.map((p, i) => (
    <View
      key={`d${i}`}
      style={{
        position: "absolute",
        left: p.x - STROKE_WIDTH / 2,
        top: p.y - STROKE_WIDTH / 2,
        width: STROKE_WIDTH,
        height: STROKE_WIDTH,
        borderRadius: STROKE_WIDTH / 2,
        backgroundColor: STROKE_COLOR,
      }}
    />
  ));
  return (
    <>
      {segments}
      {dots}
    </>
  );
}
