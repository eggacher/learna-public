/** 拍摄作业清单，核对草稿后才创建任务；离开页面即丢弃草稿。 */
import { useRef, useState } from "react";
import { Image, Platform, Pressable, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useRouter } from "expo-router";
import { TASK_SUBJECTS } from "@learna/contracts";
import { Button } from "../../components/ui/Button";
import { Field } from "../../components/ui/Field";
import { Label } from "../../components/ui/Label";
import { Row } from "../../components/ui/Row";
import { Screen } from "../../components/ui/Screen";
import { ApiError, describeApiError } from "../../lib/api";
import { createTasksFromPhoto, recognizeTaskPhoto, type PhotoDraftItem } from "../../lib/tasks-api";
import { useStudy } from "../../store/StudyProvider";
import { useTheme } from "../../theme/ThemeProvider";

const MINUTE_OPTIONS = [10, 15, 20, 25, 30] as const;

function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  let bufferLength = base64.length * 0.75;
  if (base64[base64.length - 1] === "=") {
    bufferLength--;
    if (base64[base64.length - 2] === "=") bufferLength--;
  }
  const bytes = new Uint8Array(bufferLength);
  let p = 0;
  for (let i = 0; i < base64.length; i += 4) {
    const encoded1 = lookup[base64.charCodeAt(i)];
    const encoded2 = lookup[base64.charCodeAt(i + 1)];
    const encoded3 = lookup[base64.charCodeAt(i + 2)];
    const encoded4 = lookup[base64.charCodeAt(i + 3)];
    bytes[p++] = (encoded1 << 2) | (encoded2 >> 4);
    if (base64[i + 2] !== "=") bytes[p++] = ((encoded2 & 15) << 4) | (encoded3 >> 2);
    if (base64[i + 3] !== "=") bytes[p++] = ((encoded3 & 3) << 6) | (encoded4 & 63);
  }
  return bytes;
}

export default function PhotoTask() {
  const router = useRouter();
  const { colors } = useTheme();
  const { child, refreshTasks } = useStudy();
  const [items, setItems] = useState<PhotoDraftItem[] | null>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ signature: string; key: string } | null>(null);

  if (!child.id) {
    return (
      <Screen back title="拍照添加任务" subtitle="先创建孩子档案，再安排任务。">
        <Button title="前往孩子档案" onPress={() => router.replace("/(tabs)/profile")} />
      </Screen>
    );
  }

  const choosePhoto = async (source: "camera" | "library") => {
    setError("");
    setBusy(true);
    try {
      if (source === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setError("请允许使用相机后重试。");
          return;
        }
      }
      const result = source === "camera"
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7 });
      if (result.canceled) return;
      const asset = result.assets[0];
      setPhotoUri(asset.uri);
      // 限制最长边并转成 JPEG，减少手机原图超限的机会，同时保留清单文字所需的清晰度。
      const context = ImageManipulator.manipulate(asset.uri);
      if (Math.max(asset.width, asset.height) > 2048) {
        context.resize(asset.width >= asset.height ? { width: 2048 } : { height: 2048 });
      }
      const rendered = await context.renderAsync();
      const image = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
      const bytes = image.base64 ? base64ToUint8Array(image.base64) : new Uint8Array();
      const form = new FormData();
      if (Platform.OS === "web") {
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "image/jpeg" });
        form.append("image", blob, "homework.jpg");
      } else {
        const filePart = {
          name: "homework.jpg",
          type: "image/jpeg",
          bytes: async () => bytes,
        };
        form.append("image", filePart as unknown as Blob);
      }
      const draft = await recognizeTaskPhoto(child.id, form);
      setItems(draft.items.map((item) => ({ ...item, estimatedMinutes: item.estimatedMinutes ?? 20 })));
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 413
        ? "图片超过 2.5 MB，请重新选择或拍摄后重试。"
        : describeApiError(cause));
    } finally {
      setBusy(false);
    }
  };

  const saveTasks = async () => {
    if (!items?.length || items.some((item) => !item.title.trim() || !item.subject)) {
      setError("请为每一项填写内容并选择学科。");
      return;
    }
    const valid = items.map((item) => ({
      title: item.title.trim(),
      subject: item.subject!,
      estimatedMinutes: item.estimatedMinutes ?? 20,
    }));
    const signature = JSON.stringify(valid);
    if (request.current?.signature !== signature) {
      request.current = { signature, key: `photo-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    }
    setBusy(true);
    setError("");
    try {
      await createTasksFromPhoto(child.id, valid, request.current.key);
      await refreshTasks();
      router.dismissTo("/(tabs)");
    } catch (cause) {
      setError(describeApiError(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen back title="拍照添加任务" subtitle="拍摄或选择作业清单，确认后再保存。">
      {items === null ? (
        <>
          <Button title={busy ? "正在处理…" : "拍摄作业清单"} disabled={busy} onPress={() => { void choosePhoto("camera"); }} />
          <Button secondary title="从相册选择" disabled={busy} onPress={() => { void choosePhoto("library"); }} />
        </>
      ) : (
        <>
          {/* 原型：清单照片在上，逐项核对在下，方便对照原图改识别结果。 */}
          {photoUri ? (
            <Image
              source={{ uri: photoUri }}
              resizeMode="contain"
              style={{ width: "100%", height: 220, borderRadius: 12, backgroundColor: colors.surfaceContainerLow }}
            />
          ) : null}
          <Label bold>核对识别结果</Label>
          <Label muted size={13}>看不清或学科不确定的内容，请修改后再保存。</Label>
          {items.map((item, index) => (
            <View key={index} style={{ gap: 8 }}>
              <Label bold>任务 {index + 1}</Label>
              <Field accessibilityLabel={`任务 ${index + 1}`} value={item.title} onChangeText={(title) => setItems((previous) => previous?.map((entry, i) => i === index ? { ...entry, title } : entry) ?? null)} />
              {/* 学科有十个，窄屏必须换行：不换行时「化学/生物/其他/删除」会被挤出屏幕点不到。 */}
              <Row style={{ flexWrap: "wrap", rowGap: 6 }}>
                {TASK_SUBJECTS.map(({ value: subject, label }) => (
                  <Button key={subject} compact secondary={item.subject !== subject} title={label} onPress={() => setItems((previous) => previous?.map((entry, i) => i === index ? { ...entry, subject } : entry) ?? null)} />
                ))}
                <Button compact secondary title="删除" onPress={() => setItems((previous) => previous?.filter((_, i) => i !== index) ?? null)} />
              </Row>
              <Row style={{ alignItems: "center", gap: 6 }}>
                <Label size={13} muted style={{ marginRight: 2 }}>用时</Label>
                {MINUTE_OPTIONS.map((minutes) => {
                  const selected = (item.estimatedMinutes ?? 20) === minutes;
                  return (
                    <Pressable
                      key={minutes}
                      accessibilityRole="button"
                      accessibilityLabel={`任务 ${index + 1} 预计用时 ${minutes} 分钟`}
                      onPress={() =>
                        setItems(
                          (previous) =>
                            previous?.map((entry, i) =>
                              i === index ? { ...entry, estimatedMinutes: minutes } : entry,
                            ) ?? null,
                        )
                      }
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 14,
                        backgroundColor: selected ? colors.primary : colors.surfaceContainerLow,
                        borderWidth: 1,
                        borderColor: selected ? colors.primary : colors.outlineVariant,
                      }}
                    >
                      <Label
                        size={12}
                        bold={selected}
                        color={selected ? colors.onPrimary : colors.onSurfaceVariant}
                      >
                        {minutes}分
                      </Label>
                    </Pressable>
                  );
                })}
              </Row>
            </View>
          ))}
          <Button secondary title="补充一项" onPress={() => setItems([...items, { title: "", subject: null, estimatedMinutes: 20 }])} />
          <Button title={busy ? "保存中…" : "确认创建任务"} disabled={busy} onPress={() => { void saveTasks(); }} />
        </>
      )}
      {!!error && <Label color="#BA1A1A">{error}</Label>}
    </Screen>
  );
}
