/** 检查作业页面控制器：维护采集、批改、调整及申诉的交互状态。 */
import { useEffect, useState } from "react";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams } from "expo-router";
import type { GradingBox, GradingFrameView } from "@learna/contracts";
import { useGrading } from "../../lib/use-grading";
import { prepareUpload } from "../../lib/compress-image";
import {
  adjustGradingFrame,
  createGradingAppeal,
  uploadGradingImage,
} from "../../lib/grading-api";
import { useStudy } from "../../store/StudyProvider";

export function useCheckController() {
  const { child } = useStudy();
  const params = useLocalSearchParams<{ taskId?: string }>();
  const grading = useGrading(child.id);
  const [localError, setLocalError] = useState("");
  const [photo, setPhoto] = useState<{ childId: string; uri: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void grading.loadHistory();
    // 只在孩子切换时重载历史，分页由「看更早」触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [child.id]);

  async function pick(fromCamera: boolean) {
    setLocalError("");
    try {
      if (fromCamera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setLocalError(
            "相机权限没开，可以从相册选，或到系统设置里打开相机权限。",
          );
          return;
        }
      }
      const result = await (fromCamera
        ? ImagePicker.launchCameraAsync({ quality: 0.8 })
        : ImagePicker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            quality: 0.8,
          }));
      if (result.canceled) {
        return;
      }
      // 先在设备上缩到最长边 2560 并压到 2.5 MB 内，否则服务端会 413。
      const uri = await prepareUpload(result.assets[0].uri);
      setPhoto({ childId: child.id, uri });
      await grading.submit({ uri, taskId: params.taskId ?? null });
    } catch {
      setLocalError("当前设备打不开相机，换成相册照片试试。");
    }
  }

  async function confirmAdjust(
    adjusting: GradingFrameView,
    draft: GradingBox,
  ): Promise<boolean> {
    if (!grading.report) {
      return false;
    }
    setBusy(true);
    setLocalError("");
    try {
      await adjustGradingFrame(
        child.id,
        grading.report.reportId,
        adjusting.frameId,
        {
          bbox: draft,
          expectedRevision: adjusting.revision,
        },
      );
      await grading.reload();
      return true;
    } catch (cause) {
      setLocalError(
        cause instanceof Error ? cause.message : "调整失败，稍后重试。",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitAppeal(
    frame: GradingFrameView,
    input: { note: string; supplementaryImageId: string | null },
  ) {
    if (!grading.report) {
      return;
    }
    setBusy(true);
    setLocalError("");
    try {
      const imageId = input.supplementaryImageId
        ? (
            await uploadGradingImage(
              child.id,
              await prepareUpload(input.supplementaryImageId),
            )
          ).imageId
        : null;
      await createGradingAppeal(
        child.id,
        grading.report.reportId,
        frame.frameId,
        {
          note: input.note || null,
          supplementaryImageId: imageId,
          expectedRevision: frame.revision,
        },
      );
      await grading.reload();
    } catch (cause) {
      setLocalError(
        cause instanceof Error ? cause.message : "提交失败，稍后重试。",
      );
    } finally {
      setBusy(false);
    }
  }

  function openReport(reportId: string) {
    setPhoto(null);
    void grading.openReport(reportId);
  }

  const photoUri = photo?.childId === child.id ? photo.uri : null;
  return { child, params, grading, localError, busy, photoUri, pick, openReport, confirmAdjust, submitAppeal };
}
