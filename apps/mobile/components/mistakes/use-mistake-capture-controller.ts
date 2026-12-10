/** 拍题收录控制器：负责裁剪交接、识别草稿与幂等收录。 */
import { useCallback, useEffect, useRef, useState } from "react";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system/legacy";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import type { MistakeSubject } from "@learna/contracts";
import { useStudy } from "../../store/StudyProvider";
import { prepareUpload } from "../../lib/compress-image";
import { describeApiError } from "../../lib/api";
import { recognizeMistakePhoto, uploadMistakePhoto } from "../../lib/mistake-api";
import { takeCroppedPhoto } from "../../lib/photo-crop-handoff";
import { useCollect, newRequestKey } from "../../lib/use-mistakes";

type Phase = "idle" | "uploading" | "recognizing" | "draft" | "failed";

export function useMistakeCaptureController() {
  const router = useRouter();
  const { child } = useStudy();
  const collect = useCollect(child.id);
  const params = useLocalSearchParams<{ imageUrl?: string; questionHint?: string }>();

  // 从辅导对话带题图进来时就已经在传，首帧就显示「正在上传」，不要先闪一下拍题按钮
  const [phase, setPhase] = useState<Phase>(params.imageUrl ? "uploading" : "idle");
  const [error, setError] = useState("");
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [photoId, setPhotoId] = useState<string | null>(null);
  // 草稿：识别结果只是初值，孩子改过之后以孩子改的为准
  const [question, setQuestion] = useState("");
  const [studentAnswer, setStudentAnswer] = useState("");
  const [subject, setSubject] = useState<MistakeSubject | null>(null);
  const [confidence, setConfidence] = useState<number | null>(null);
  const [hasDiagram, setHasDiagram] = useState(false);
  const [diagramAssessed, setDiagramAssessed] = useState(false);

  /** 识别失败时保留未知，只有手动切换才算孩子确认过。 */
  function confirmHasDiagram(value: boolean) {
    setHasDiagram(value);
    setDiagramAssessed(true);
  }
  // 幂等键在「一次拍题」内固定：重试不会产生第二条收录
  const [requestKey, setRequestKey] = useState(newRequestKey);
  /** 从对话带过来的题图只处理一次：参数不变时不要重复上传 */
  const handoffRef = useRef(false);

  /** 上传 + 识别：不论题图是刚拍的还是从对话带过来的，之后都走这一段。 */
  async function analyze(uri: string) {
    setLocalUri(uri);
    // 新照片识别失败时不能沿用上一张照片的含图判断。
    setHasDiagram(false);
    setDiagramAssessed(false);
    setPhase("uploading");

    // 用局部变量而不是 photoId 状态：catch 里要判断「照片已经上去了吗」，
    // 读状态拿到的是渲染时的旧值（刚 set 的还没生效）。
    let uploadedPhotoId: string | null = null;
    try {
      const uploaded = await uploadMistakePhoto(child.id, uri);
      uploadedPhotoId = uploaded.photoId;
      setPhotoId(uploaded.photoId);

      setPhase("recognizing");
      const recognized = await recognizeMistakePhoto(child.id, uploaded.photoId);
      // 识别不出题干时用孩子在对话里说过的话兜底：宁可拿孩子原话也不要空题干
      const recognizedQuestion = recognized.question?.trim() ?? "";
      setQuestion(recognizedQuestion || (params.questionHint ?? ""));
      setStudentAnswer(recognized.studentAnswer ?? "");
      setSubject(recognized.subject ?? null);
      setConfidence(recognized.confidence ?? null);
      setHasDiagram(recognized.hasDiagram);
      setDiagramAssessed(true);
      setRequestKey(newRequestKey());
      setPhase("draft");
    } catch (cause) {
      // 识别失败可以直接手写题干，不必重拍；照片都没上去就得重拍
      setError(describeApiError(cause));
      setPhase(uploadedPhotoId ? "draft" : "failed");
    }
  }

  /** 裁剪页回前台触发 focus 回调时要用到当时的 analyze：经 ref 拿最新闭包，避免旧 child.id
   * （赋值放 effect 里：渲染期不许碰 ref）*/
  const analyzeRef = useRef(analyze);
  useEffect(() => {
    analyzeRef.current = analyze;
  });

  // 裁剪页交回裁好的图：取走即清，空手回来说明取消了裁剪，什么都不做
  useFocusEffect(
    useCallback(() => {
      const cropped = takeCroppedPhoto();
      if (!cropped) return;
      void (async () => {
        try {
          await analyzeRef.current(await prepareUpload(cropped.uri));
        } catch (cause) {
          setError(describeApiError(cause));
          setPhase("failed");
        }
      })();
    }, []),
  );

  // 对话里「收录这道题」过来的：先把题图下到本地，再交给同一条链路
  useEffect(() => {
    if (!params.imageUrl || handoffRef.current) return;
    handoffRef.current = true;
    void (async () => {
      try {
        const target = `${FileSystem.cacheDirectory ?? ""}tutor-handoff-${Date.now()}.jpg`;
        const downloaded = await FileSystem.downloadAsync(params.imageUrl!, target);
        if (downloaded.status !== 200) {
          setError("题图已经过期了，回到对话刷新一下，或者自己重拍一张。");
          setPhase("failed");
          return;
        }
        // 对话题图常是整屏截图，同样先过裁剪页，裁完回本页再上传识别
        router.push({ pathname: "/photo-crop", params: { uri: downloaded.uri } });
      } catch (cause) {
        setError(describeApiError(cause));
        setPhase("failed");
      }
    })();
    // 只依赖 imageUrl：questionHint 在裁剪回来后的识别兑底里才用，不进这个 effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.imageUrl]);

  async function pick(fromCamera: boolean) {
    setError("");
    try {
      if (fromCamera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setError("相机权限没开，可以从相册选，或到系统设置里打开相机权限。");
          return;
        }
      }
      const result = await (fromCamera
        ? ImagePicker.launchCameraAsync({ quality: 0.8 })
        : ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 }));
      if (result.canceled) return;

      // 先过裁剪页：默认框已就位，直接确认=自动裁；裁完回本页再上传识别
      router.push({ pathname: "/photo-crop", params: { uri: result.assets[0].uri } });
    } catch (cause) {
      // 这里只剩拍照权限与取图失败：题图还没进入上传链路
      setError(describeApiError(cause));
      setPhase("failed");
    }
  }

  async function submit() {
    if (!photoId || !question.trim()) return;
    await collect.submit(
      [
        {
          clientItemId: `photo:${photoId}`,
          source: {
            type: "DIRECT_PHOTO",
            photoId,
            confirmed: {
              question: question.trim(),
              studentAnswer: studentAnswer.trim() || null,
              subject,
              ...(diagramAssessed ? { hasDiagram } : {}),
            },
          },
        },
      ],
      requestKey,
    );
  }

  const busy = phase === "uploading" || phase === "recognizing";
  const collected =
    collect.phase === "done" && collect.items.some((item) => item.status === "COLLECTED" || item.status === "DUPLICATE");

  return {
    phase, setPhase, error, localUri, setLocalUri, photoId, setPhotoId,
    question, setQuestion, studentAnswer, setStudentAnswer, subject, setSubject,
    confidence, setConfidence, hasDiagram, setHasDiagram: confirmHasDiagram, diagramAssessed, collect, busy, collected, pick, submit,
  };
}
