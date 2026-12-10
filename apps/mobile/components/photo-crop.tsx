/**
 * 可嵌入的「底图 + 裁剪」画布：contain 展示底图，裁剪态给默认框（内缩 8%）与
 * 四角可拖把手，确认时按原图分辨率裁切（expo-image-manipulator）并回调新图。
 *
 * 只管裁剪，不含上传与路由：拍错题本等「只裁不圈」的入口（app/photo-crop）直接用；
 * 解惑页（app/chat-image-edit）要圈选，把笔迹图层经 frameContent 渲染进显示矩形、
 * 圈选手势经 frameGesture 挂上、烧图用的 View 引用经 frameViewRef 带出去。
 *
 * 坐标系约定：手势与覆盖层都用「画布容器」的本地坐标；图片显示矩形 frame 只是
 * 画布内的一段子区域，负责 contain 定位与「显示↔原图」换算。
 * 手势统一走 gesture-handler（与题框图层 grading/frame-overlay 同范式）：
 * 裁剪手势挂在四个角把手上，worklet 内用 runOnJS 回 JS 更新状态。
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type Ref,
} from "react";
import { Image, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import {
  Gesture,
  GestureDetector,
  type GestureType,
  type GestureUpdateEvent,
  type PanGestureHandlerEventPayload,
} from "react-native-gesture-handler";
import { runOnJS } from "react-native-reanimated";
import * as ImageManipulator from "expo-image-manipulator";

/** 裁剪框四角把手的半径：既是视觉尺寸也是触控热区。 */
const HANDLE_RADIUS = 24;
/** 原图坐标下允许的最小裁剪尺寸。 */
const MIN_CROP_SIZE = 32;
/** 裁剪框默认内缩比例。 */
const CROP_INSET_RATIO = 0.08;

interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}
type Corner = "tl" | "tr" | "bl" | "br";

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 裁剪结果：新图 uri 与像素尺寸，页面用它更新自己的底图状态 */
export interface CroppedImage {
  uri: string;
  width: number;
  height: number;
}

export interface PhotoCropHandle {
  /** 「✓ 就裁这块」：执行裁切并回调 onCropped；按钮 busy 由页面管理 */
  confirmCrop: () => Promise<void>;
  /** 恢复完整照片与默认裁剪框。 */
  resetCrop: () => void;
}

interface PhotoCropCanvasProps {
  /** 底图（本地临时文件 uri）；裁剪确认后页面用 onCropped 的结果更新它 */
  imageUri: string;
  /** true 显示裁剪框（每次进入都是默认框）；false 只 contain 展示底图 */
  cropping: boolean;
  /** 只裁剪页面允许缩放和平移；圈画页面保留自己的手势。 */
  allowPhotoZoom?: boolean;
  /** 裁切成功回调（组件内部执行裁切，不负责上传） */
  onCropped: (image: CroppedImage) => void;
  /** 裁切失败的文案回调 */
  onCropError?: (message: string) => void;
  /** 渲染进显示矩形的页面自有图层（如圈选笔迹），与底图同层同边界 */
  frameContent?: ReactNode;
  /** 显示矩形的 View 引用：解惑页烧笔迹截图用 */
  frameViewRef?: Ref<ComponentRef<typeof View>>;
  /** 挂在显示矩形上的页面手势（解惑页圈选）；裁剪把手手势由组件自带 */
  frameGesture?: GestureType;
}

export const PhotoCropCanvas = forwardRef<PhotoCropHandle, PhotoCropCanvasProps>(
  function PhotoCropCanvas({
    imageUri,
    cropping,
    allowPhotoZoom = false,
    onCropped,
    onCropError,
    frameContent,
    frameViewRef,
    frameGesture,
  }, ref) {
    /** 原图像素尺寸：裁剪坐标换算的基准 */
    const [imageSize, setImageSize] = useState<Size>({ width: 0, height: 0 });
    /** 画布容器尺寸 */
    const [canvasSize, setCanvasSize] = useState<Size>({ width: 0, height: 0 });
    /** 图片在画布中的显示矩形（contain 结果） */
    const baseFrame = useMemo<Frame | null>(() => {
      if (!canvasSize.width || !imageSize.width) return null;
      const scale = Math.min(canvasSize.width / imageSize.width, canvasSize.height / imageSize.height);
      const w = imageSize.width * scale;
      const h = imageSize.height * scale;
      return { x: (canvasSize.width - w) / 2, y: (canvasSize.height - h) / 2, w, h };
    }, [canvasSize, imageSize]);
    const [photoTransform, setPhotoTransform] = useState({ scale: 1, x: 0, y: 0 });
    const frame = useMemo<Frame | null>(() => {
      if (!baseFrame) {
        return null;
      }
      const width = baseFrame.w * photoTransform.scale;
      const height = baseFrame.h * photoTransform.scale;
      return {
        x: baseFrame.x - (width - baseFrame.w) / 2 + photoTransform.x,
        y: baseFrame.y - (height - baseFrame.h) / 2 + photoTransform.y,
        w: width,
        h: height,
      };
    }, [baseFrame, photoTransform]);

    /** 裁剪框：左上角 + 宽高（画布坐标）；null 表示用默认框（内缩 8%） */
    const [cropRect, setCropRect] = useState<Point | null>(null);
    const [cropSize, setCropSize] = useState<Point | null>(null);

    // 错误回调放进 ref：读最新值的同时不让测量 effect 随父组件重渲染反复执行
    // （赋值放 effect 里：渲染期不许碰 ref）
    const onCropErrorRef = useRef(onCropError);
    useEffect(() => {
      onCropErrorRef.current = onCropError;
    });

    useEffect(() => {
      Image.getSize(
        imageUri,
        (width, height) => setImageSize({ width, height }),
        () => onCropErrorRef.current?.("图片读不出来"),
      );
    }, [imageUri]);

    // 每次进入裁剪态都回到默认框：上一次拖的框对新底图已无意义。
    // 用「渲染期调整派生状态」范式（React 官方推荐），不进 effect，避开级联渲染
    const [cropSessionOpen, setCropSessionOpen] = useState(cropping);
    if (cropping !== cropSessionOpen) {
      setCropSessionOpen(cropping);
      if (cropping) {
        setCropRect(null);
        setCropSize(null);
      }
    }

    // 默认裁剪框是纯派生值：不用 effect 预置，读时现算（见 cropBox）
    const cropBox: { rect: Point; size: Point } | null = useMemo(() => {
      if (!frame) return null;
      return {
        rect:
          cropRect ?? {
            x: frame.x + frame.w * CROP_INSET_RATIO,
            y: frame.y + frame.h * CROP_INSET_RATIO,
          },
        size:
          cropSize ?? {
            x: frame.w * (1 - CROP_INSET_RATIO * 2),
            y: frame.h * (1 - CROP_INSET_RATIO * 2),
          },
      };
    }, [frame, cropRect, cropSize]);

    const onCanvasLayout = useCallback((event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      setCanvasSize((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
    }, []);

    /** 显示矩形内的画布坐标 → 原图像素坐标 */
    const toImagePixel = useCallback(
      (p: Point): Point => {
        if (!frame) return p;
        return {
          x: ((p.x - frame.x) * imageSize.width) / frame.w,
          y: ((p.y - frame.y) * imageSize.height) / frame.h,
        };
      },
      [frame, imageSize],
    );

    const confirmCrop = useCallback(async () => {
      if (!frame || !imageSize.width || !cropBox) return;
      const topLeft = toImagePixel(cropBox.rect);
      const width = Math.max(MIN_CROP_SIZE, Math.round((cropBox.size.x * imageSize.width) / frame.w));
      const height = Math.max(MIN_CROP_SIZE, Math.round((cropBox.size.y * imageSize.height) / frame.h));
      const originX = Math.max(0, Math.min(Math.round(topLeft.x), imageSize.width - MIN_CROP_SIZE));
      const originY = Math.max(0, Math.min(Math.round(topLeft.y), imageSize.height - MIN_CROP_SIZE));
      try {
        const result = await ImageManipulator.manipulateAsync(
          imageUri,
          [
            {
              crop: {
                originX,
                originY,
                width: Math.min(width, imageSize.width - originX),
                height: Math.min(height, imageSize.height - originY),
              },
            },
          ],
          { compress: 0.95, format: ImageManipulator.SaveFormat.JPEG },
        );
        // 新底图回到默认框：来源页想再裁还能再裁
        setCropRect(null);
        setCropSize(null);
        onCropped({ uri: result.uri, width: result.width, height: result.height });
      } catch {
        onCropErrorRef.current?.("裁剪失败，再试一次");
      }
    }, [frame, imageSize, imageUri, cropBox, toImagePixel, onCropped]);

    const resetCrop = useCallback(() => {
      setPhotoTransform({ scale: 1, x: 0, y: 0 });
      setCropRect(null);
      setCropSize(null);
    }, []);

    useImperativeHandle(ref, () => ({ confirmCrop, resetCrop }), [confirmCrop, resetCrop]);

    // 手势开始时冻结裁剪框，后续只移动底图，确保框内始终对应原图中的同一块区域。
    const gestureState = useRef<{
      baseFrame: Frame;
      rect: Point;
      size: Point;
      transform: { scale: number; x: number; y: number };
    } | null>(null);
    const currentGestureState = useRef({ baseFrame, cropBox, photoTransform });
    useEffect(() => {
      currentGestureState.current = { baseFrame, cropBox, photoTransform };
    }, [baseFrame, cropBox, photoTransform]);

    const beginPhotoGesture = useCallback(() => {
      const current = currentGestureState.current;
      if (!current.baseFrame || !current.cropBox) {
        return;
      }
      gestureState.current = {
        baseFrame: current.baseFrame,
        rect: current.cropBox.rect,
        size: current.cropBox.size,
        transform: current.photoTransform,
      };
      setCropRect(current.cropBox.rect);
      setCropSize(current.cropBox.size);
    }, []);

    const updatePhotoGesture = useCallback((scaleFactor: number, translationX: number, translationY: number) => {
      const start = gestureState.current;
      if (!start) {
        return;
      }
      const scale = Math.max(1, Math.min(8, start.transform.scale * scaleFactor));
      const width = start.baseFrame.w * scale;
      const height = start.baseFrame.h * scale;
      const centeredX = start.baseFrame.x - (width - start.baseFrame.w) / 2;
      const centeredY = start.baseFrame.y - (height - start.baseFrame.h) / 2;
      // 限制底图覆盖裁剪框：否则框里露出画布空白，裁出内容会与预览不一致。
      const minX = start.rect.x + start.size.x - width - centeredX;
      const maxX = start.rect.x - centeredX;
      const minY = start.rect.y + start.size.y - height - centeredY;
      const maxY = start.rect.y - centeredY;
      setPhotoTransform({
        scale,
        x: Math.max(minX, Math.min(maxX, start.transform.x + translationX)),
        y: Math.max(minY, Math.min(maxY, start.transform.y + translationY)),
      });
    }, []);

    /** 拖角把手：把手在画布内的中心坐标已知，加上把手内偏移就是角点画布坐标 */
    const moveCropCorner = useCallback(
      (corner: Corner, centerX: number, centerY: number) => {
        if (!frame || !cropBox) return;
        // 放大后图片可能超出画布，角点仍须留在可见画布与图片的交集中。
        const clampedX = Math.max(0, frame.x, Math.min(centerX, canvasSize.width, frame.x + frame.w));
        const clampedY = Math.max(0, frame.y, Math.min(centerY, canvasSize.height, frame.y + frame.h));
        const left = cropBox.rect.x;
        const top = cropBox.rect.y;
        const right = left + cropBox.size.x;
        const bottom = top + cropBox.size.y;
        const nextLeft = corner === "tl" || corner === "bl" ? clampedX : left;
        const nextTop = corner === "tl" || corner === "tr" ? clampedY : top;
        const nextRight = corner === "tr" || corner === "br" ? clampedX : right;
        const nextBottom = corner === "bl" || corner === "br" ? clampedY : bottom;
        setCropRect({ x: nextLeft, y: nextTop });
        setCropSize({
          x: Math.max(MIN_CROP_SIZE, nextRight - nextLeft),
          y: Math.max(MIN_CROP_SIZE, nextBottom - nextTop),
        });
      },
      [frame, cropBox, canvasSize],
    );

    // frame 未测好前给 undefined 值没关系：这段只在 frame 就位后才渲染
    const frameView = (
      <View
        ref={frameViewRef}
        collapsable={false}
        style={{ position: "absolute", left: frame?.x, top: frame?.y, width: frame?.w, height: frame?.h }}
      >
        <Image source={{ uri: imageUri }} style={styles.image} resizeMode="stretch" />
        {frameContent}
      </View>
    );

    return (
      <View style={styles.canvas} onLayout={onCanvasLayout}>
        {frame
          ? frameGesture
            ? <GestureDetector gesture={frameGesture}>{frameView}</GestureDetector>
            : allowPhotoZoom && cropping
              ? <PhotoGesture onBegin={beginPhotoGesture} onUpdate={updatePhotoGesture}>{frameView}</PhotoGesture>
              : frameView
          : null}
        {cropping && frame && cropBox ? (
          <CropOverlay
            canvas={canvasSize}
            frame={frame}
            rect={cropBox.rect}
            size={cropBox.size}
            onDragCorner={moveCropCorner}
          />
        ) : null}
      </View>
    );
  },
);

/** 照片手势与裁剪把手分开，避免缩放和拖动抢占四角操作。 */
function PhotoGesture({ children, onBegin, onUpdate }: {
  children: React.ReactElement;
  onBegin: () => void;
  onUpdate: (scale: number, x: number, y: number) => void;
}) {
  const gesture = useMemo(() => {
    const pinch = Gesture.Pinch()
      .onStart(() => runOnJS(onBegin)())
      .onUpdate((event) => runOnJS(onUpdate)(event.scale, 0, 0));
    const pan = Gesture.Pan()
      .maxPointers(1)
      .onStart(() => runOnJS(onBegin)())
      .onUpdate((event) => runOnJS(onUpdate)(1, event.translationX, event.translationY));
    return Gesture.Simultaneous(pinch, pan);
  }, [onBegin, onUpdate]);
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

/**
 * 裁剪态：框外四条压暗边 + 白框 + 四角可拖把手。
 * 手势各归各把手（GestureDetector 挂把手 View）：e.x/y 是把手内偏移，
 * 加上把手中心在画布内的已知坐标就得到角点画布坐标，交给 onDragCorner。
 */
function CropOverlay({
  canvas,
  frame,
  rect,
  size,
  onDragCorner,
}: {
  canvas: Size;
  frame: Frame;
  rect: Point;
  size: Point;
  onDragCorner: (corner: Corner, centerX: number, centerY: number) => void;
}) {
  const left = Math.min(rect.x, rect.x + size.x);
  const top = Math.min(rect.y, rect.y + size.y);
  const right = left + size.x;
  const bottom = top + size.y;
  const corners: { corner: Corner; x: number; y: number }[] = [
    { corner: "tl", x: left, y: top },
    { corner: "tr", x: right, y: top },
    { corner: "bl", x: left, y: bottom },
    { corner: "br", x: right, y: bottom },
  ];
  return (
    <>
      {/* 压暗边按画布尺寸算：横竖留白不一定相等，不能假设 frame 四边留白一样宽。 */}
      <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: canvas.width, height: top, backgroundColor: "rgba(0,0,0,0.45)" }} />
      <View pointerEvents="none" style={{ position: "absolute", left: 0, top: bottom, width: canvas.width, height: Math.max(0, canvas.height - bottom), backgroundColor: "rgba(0,0,0,0.45)" }} />
      <View pointerEvents="none" style={{ position: "absolute", left: 0, top, width: left, height: size.y, backgroundColor: "rgba(0,0,0,0.45)" }} />
      <View pointerEvents="none" style={{ position: "absolute", left: right, top, width: Math.max(0, canvas.width - right), height: size.y, backgroundColor: "rgba(0,0,0,0.45)" }} />
      <View pointerEvents="none" style={{ position: "absolute", left, top, width: size.x, height: size.y, borderWidth: 2, borderColor: "#fff" }} />
      {corners.map(({ corner, x, y }) => (
        <CropHandle key={corner} corner={corner} centerX={x} centerY={y} onDragCorner={onDragCorner} />
      ))}
    </>
  );
}

/** 单个角把手：Gesture.Pan 现场创建（gesture-handler 官方范式），把手中心坐标闭包捕获 */
function CropHandle({
  corner,
  centerX,
  centerY,
  onDragCorner,
}: {
  corner: Corner;
  centerX: number;
  centerY: number;
  onDragCorner: (corner: Corner, centerX: number, centerY: number) => void;
}) {
  const panGesture = Gesture.Pan().onUpdate((event: GestureUpdateEvent<PanGestureHandlerEventPayload>) => {
    runOnJS(onDragCorner)(corner, centerX + event.x - HANDLE_RADIUS, centerY + event.y - HANDLE_RADIUS);
  });
  return (
    <GestureDetector gesture={panGesture}>
      <View
        style={{
          position: "absolute",
          left: centerX - HANDLE_RADIUS,
          top: centerY - HANDLE_RADIUS,
          width: HANDLE_RADIUS * 2,
          height: HANDLE_RADIUS * 2,
          borderRadius: HANDLE_RADIUS,
          borderWidth: 2,
          borderColor: "#fff",
          backgroundColor: "rgba(255,255,255,0.25)",
        }}
      />
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1, margin: 12, overflow: "hidden" },
  image: { width: "100%", height: "100%" },
});
