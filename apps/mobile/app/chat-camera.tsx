/**
 * 聊天发图的拍照页：全屏取景 + 底部「相册入口 / 快门」。
 *
 * - 快门拍完、相册选完都 replace 到 /chat-image-edit 编辑页：
 *   replace 而非 push，让编辑页的「完成 / 返回」一步回聊天页，不留相机页在栈里；
 * - 相册走系统 photo picker（与拍题收录同一入口），取消则留在取景页；
 * - 相机权限未授予时先渲染引导态，授予后才有取景画面。
 */
import { useCallback, useRef, type ComponentRef } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { Label } from "../components/ui/Label";

type CameraHandle = ComponentRef<typeof CameraView>;

export default function ChatCameraScreen() {
  // 横屏平板按可用高度调整取景框，避免沿用手机比例时变成细长条。
  const { width, height } = useWindowDimensions();
  const wideLandscape = width >= 900 && width > height;
  const params = useLocalSearchParams<{ childId: string }>();
  const childId = typeof params.childId === "string" ? params.childId : "";
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraHandle | null>(null);
  const workingRef = useRef(false);

  /** 拍完/选完进编辑页；replace 让返回语义保持在聊天页。 */
  const goToEditor = useCallback(
    (uri: string) => {
      router.replace({
        pathname: "/chat-image-edit",
        params: { uri, childId },
      });
    },
    [childId],
  );

  const takePicture = useCallback(async () => {
    if (!cameraRef.current || workingRef.current) return;
    workingRef.current = true;
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.8,
        exif: false,
      });
      if (photo?.uri) goToEditor(photo.uri);
    } finally {
      workingRef.current = false;
    }
  }, [goToEditor]);

  const pickFromLibrary = useCallback(async () => {
    if (workingRef.current) return;
    workingRef.current = true;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8 });
      if (!result.canceled && result.assets[0]?.uri) {
        goToEditor(result.assets[0].uri);
      }
    } finally {
      workingRef.current = false;
    }
  }, [goToEditor]);

  if (!permission) {
    return (
      <View style={styles.centeredDark}>
        <Label size={13} muted>
          正在准备相机…
        </Label>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.centeredDark}>
        <View style={{ gap: 14, paddingHorizontal: 32, alignItems: "center" }}>
          <Label size={15} bold>
            需要相机权限
          </Label>
          <Label size={12} muted style={{ textAlign: "center", lineHeight: 20 }}>
            小书童要用相机拍下题目，拍完你可以圈一圈、裁一裁再问。
          </Label>
          {permission.canAskAgain ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="允许使用相机"
              onPress={() => void requestPermission()}
              style={styles.grantButton}
            >
              <Label size={13} bold>
                允许使用相机
              </Label>
            </Pressable>
          ) : (
            <Label size={11} muted>
              已拒绝过权限，请到系统设置里开启相机。
            </Label>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回"
            onPress={() => router.back()}
            style={{ paddingVertical: 6 }}
          >
            <Label size={12} muted>
              先不了，返回
            </Label>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView ref={cameraRef} style={styles.camera} facing="back" mode="picture" />

      {/* 取景框：中间留亮区、四周压暗，提示句贴在框下方（原型）；不吃触摸，快门照旧可点 */}
      <View pointerEvents="none" style={styles.frameOverlay}>
        <View style={{ flex: wideLandscape ? 25 : 34, backgroundColor: MASK_COLOR }} />
        <View style={{ flexDirection: "row", flex: wideLandscape ? 42 : 22 }}>
          <View style={{ width: wideLandscape ? "20%" : "11%", backgroundColor: MASK_COLOR }} />
          <View style={styles.frameBox}>
            <View style={[styles.corner, styles.cornerTopLeft]} />
            <View style={[styles.corner, styles.cornerTopRight]} />
            <View style={[styles.corner, styles.cornerBottomLeft]} />
            <View style={[styles.corner, styles.cornerBottomRight]} />
          </View>
          <View style={{ width: wideLandscape ? "20%" : "11%", backgroundColor: MASK_COLOR }} />
        </View>
        <View style={{ flex: wideLandscape ? 33 : 44, backgroundColor: MASK_COLOR, alignItems: "center", paddingTop: 14 }}>
          <Label size={13} color="#FFFFFF">
            把这道题放进框里，字迹拍清楚
          </Label>
        </View>
      </View>

      {/* 左上角关闭 */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="关闭相机"
        hitSlop={10}
        onPress={() => router.back()}
        style={styles.closeButton}
      >
        <Ionicons name="close" size={26} color="#FFFFFF" />
      </Pressable>

      {/* 底部控制栏：左侧相册入口，中间快门，右侧留空配重 */}
      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="从相册选择"
          hitSlop={8}
          onPress={() => void pickFromLibrary()}
          style={({ pressed }) => [
            styles.libraryBox,
            { opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <Ionicons name="images-outline" size={22} color="#FFFFFF" />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="拍照"
          onPress={() => void takePicture()}
          style={({ pressed }) => [
            styles.shutterRing,
            { borderColor: pressed ? "#BBBBBB" : "#FFFFFF" },
          ]}
        >
          <View style={styles.shutterCore} />
        </Pressable>

        <View style={styles.libraryBox} />
      </View>
    </View>
  );
}

const MASK_COLOR = "rgba(11,15,23,0.55)";
const CORNER_COLOR = "#FF6B4A";

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000000" },
  camera: { flex: 1 },
  centeredDark: {
    flex: 1,
    backgroundColor: "#000000",
    alignItems: "center",
    justifyContent: "center",
  },
  grantButton: {
    minHeight: 44,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    backgroundColor: "#D9F76A",
  },
  frameOverlay: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
  frameBox: { flex: 1 },
  corner: {
    position: "absolute",
    width: 26,
    height: 26,
    borderColor: CORNER_COLOR,
  },
  cornerTopLeft: {
    left: 0,
    top: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 10,
  },
  cornerTopRight: {
    right: 0,
    top: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 10,
  },
  cornerBottomLeft: {
    left: 0,
    bottom: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 10,
  },
  cornerBottomRight: {
    right: 0,
    bottom: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 10,
  },
  closeButton: {
    position: "absolute",
    top: 54,
    left: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  controls: {
    position: "absolute",
    bottom: 34,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 30,
  },
  libraryBox: {
    width: 48,
    height: 48,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.75)",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterRing: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  shutterCore: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "#FFFFFF",
  },
});
