/**
 * 资料上传控制器（S24 A②）：拍照 / 相册多选 / 传文件三条来源共用一条上传路径。
 * 逐文件上传，失败不阻断剩余；后端判定重复时提示已在库里，不重复解析。
 */
import { useCallback, useState } from "react";
import { Alert } from "react-native";
import { describeApiError } from "./api";
import { uploadMaterialFile, type MaterialFileInput } from "./materials-api";

export interface MaterialUploadState {
  uploadingText: string | null;
  errorText: string | null;
  pickImages: (source: "camera" | "library") => Promise<void>;
  pickDocuments: () => Promise<void>;
  clearError: () => void;
}

export function useMaterialUpload(
  childId: string,
  onFinished: () => void | Promise<void>,
): MaterialUploadState {
  const [uploadingText, setUploadingText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const startUpload = useCallback(
    async (files: MaterialFileInput[]) => {
      if (!childId || files.length === 0) {
        return;
      }
      setUploadingText(`正在上传 0/${files.length}…`);
      let failed = 0;
      const duplicates: string[] = [];
      for (const [index, file] of files.entries()) {
        setUploadingText(`正在上传 ${index + 1}/${files.length}…`);
        try {
          const response = await uploadMaterialFile(childId, file);
          for (const material of response.materials) {
            if (material.duplicate) {
              duplicates.push(material.title);
            }
          }
        } catch {
          failed += 1;
        }
      }
      setUploadingText(null);
      if (failed > 0) {
        setErrorText(`${failed} 个文件上传失败，请重试`);
      }
      await onFinished();
      if (duplicates.length > 0) {
        const titleList = duplicates.map((title) => `《${title}》`).join("\n");
        Alert.alert(
          "已录入过",
          `${titleList}之前已经上传过，本次没有重复解析。可以在下方列表里找到它。`,
        );
      }
    },
    [childId, onFinished],
  );

  const pickImages = useCallback(
    async (source: "camera" | "library") => {
      const ImagePicker = await import("expo-image-picker");
      if (source === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setErrorText("没有相机权限，去系统设置里打开");
          return;
        }
        const result = await ImagePicker.launchCameraAsync({ quality: 0.8 });
        if (!result.canceled && result.assets[0]) {
          await startUpload([
            { uri: result.assets[0].uri, name: "page.jpg", mimeType: "image/jpeg" },
          ]);
        }
        return;
      }
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setErrorText("没有相册权限，去系统设置里打开");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.8,
        allowsMultipleSelection: true,
        selectionLimit: 10,
      });
      if (!result.canceled) {
        await startUpload(
          result.assets.map((asset) => ({
            uri: asset.uri,
            name: asset.fileName ?? "photo.jpg",
            mimeType: asset.mimeType ?? "image/jpeg",
          })),
        );
      }
    },
    [startUpload],
  );

  const pickDocuments = useCallback(async () => {
    const DocumentPicker = await import("expo-document-picker");
    const result = await DocumentPicker.getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (!result.canceled) {
      await startUpload(
        result.assets.map((asset) => ({
          uri: asset.uri,
          name: asset.name,
          mimeType: asset.mimeType ?? "application/octet-stream",
        })),
      );
    }
  }, [startUpload]);

  const clearError = useCallback(() => setErrorText(null), []);

  return { uploadingText, errorText, pickImages, pickDocuments, clearError };
}
