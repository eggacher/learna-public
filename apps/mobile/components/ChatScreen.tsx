/**
 * 小书童对话屏（S8 D 步）：解惑页普通聊天与专注求助共用一套对话界面。
 *
 * 与原型的分工差别：原型用固定话术假回复，这里一律走真实服务——
 * 消息以服务端为准、回应靠轮询推进、失败如实说，前端不判断任何「讲得对不对」。
 *
 * 三条孩子可感知的纪律：
 * ① 先引导后解法：「还是不会，看完整解法」是唯一入口，其余轮次只给引导；
 * ② 语音转写只填进输入框，识别结束绝不自动发送（AC-041）；
 * ③ 朗读点击才播、再点即停，且念之前先剥掉公式（念 LaTeX 源码是噪音）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import * as Speech from "expo-speech";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import type {
  CreateDictationTaskRequest,
  DictationCard,
  DictationWordCard,
  DictationWordSnapshot,
  TutorMessageView,
} from "@learna/contracts";
import { createDictationTask } from "../lib/dictation-api";
import { fetchDictationWordlist } from "../lib/materials-api";
import { describeApiError } from "../lib/api";
import { animationStepLines, describeAnimationFailure, describeAnimationProgress } from "../lib/animation-progress";
import { useRouter, useFocusEffect } from "expo-router";
import { Field } from "./ui/Field";
import { Icon } from "./ui/Icon";
import { Label } from "./ui/Label";
import { Row } from "./ui/Row";
import { Screen } from "./ui/Screen";
import { TextAction } from "./ui/TextAction";
import { PageHeader } from "./layout/PageHeader";
import { Panel } from "./ui/Panel";
import { useExpandedForm, useSideColumn } from "./layout/useSideColumn";
import { MarkdownText } from "./math/markdown-text";
import { MathText } from "./math/math-text";
import { listTutorMessages } from "../lib/tutor-api";
import { AnimationCard } from "./tutor/animation-card";
import { useStudy } from "../store/StudyProvider";
import {
  useTutorConversation,
  useTutorHistory,
  useTutorSession,
  type TutorTarget,
} from "../lib/use-tutor";
import { useVoiceInput } from "../lib/use-voice-input";
import { loadAutoRead, saveAutoRead } from "../lib/device";
import { useTheme } from "../theme/ThemeProvider";
import { toSpeakableText } from "../lib/tutor-speech";
import { takeChatImage } from "../lib/chat-image-pick";

/** 听写卡/候选的量词：按对话口径说人话，没说类型（混排）用「项」。 */
function dictationKindUnit(kind: "WORD" | "PHRASE" | "SENTENCE" | "PASSAGE" | "MIXED" | undefined): string {
  if (kind === "WORD") return "个单词";
  if (kind === "PHRASE") return "个词组";
  if (kind === "SENTENCE") return "个句子";
  return "项可听写内容";
}

// ---------- 录音声波柱：moti 在新架构（Fabric）下渲染会崩「Text strings」，
// 所以这 7 根柱子用 reanimated 直接写，不走 MotiView。 ----------

function VoiceBar({ index, active, color }: { index: number; active: boolean; color: string }) {
  const height = useSharedValue(5);
  const barStyle = useAnimatedStyle(() => ({ height: height.value }));

  useEffect(() => {
    // sharedValue.value 赋值是 reanimated 的标准写法；react-hooks/immutability 不认识，整段豁免
    /* eslint-disable react-hooks/immutability */
    if (active) {
      // 每根柱用自己的相位错开，形成上下起伏的波形；录完回落到 5 静止
      height.value = 5;
      height.value = withDelay(
        index * 70,
        withRepeat(withSequence(withTiming(24, { duration: 210 }), withTiming(5, { duration: 210 })), -1),
      );
      return;
    }
    height.value = withTiming(5, { duration: 180 });
    /* eslint-enable react-hooks/immutability */
  }, [active, height, index]);

  return <Animated.View style={[{ width: 4, borderRadius: 2, backgroundColor: color }, barStyle]} />;
}
/**
 * 「还是不会，看完整解法」只对真在解题的回应有意义。
 * 意图缺失（历史消息）按可求解法处理：宁可多一个按钮，也不要让孩子卡住没入口。
 */
function answerableIntent(intent: TutorMessageView["intent"]): boolean {
  if (!intent) return true;
  // WEB_LOOKUP 是查资料不是解题，后面接「还是不会」没有对象
  return intent === "QUESTION" || intent === "TASK_HELP" || intent === "MISTAKE_REVIEW";
}

export function ChatScreen(props: { target: TutorTarget; back?: boolean; initialDraft?: string }) {
  const { child } = useStudy();
  // 换孩子/换会话整体重挂：不做跨账号的状态清理，直接换一个干净的世界
  const key = "kind" in props.target ? `${child.id}:${JSON.stringify(props.target)}` : child.id;
  return <ChatLauncher key={key} {...props} />;
}

/** 新对话重挂界面，旧会话留在服务端继续生成；重试仍由会话 hook 使用同一幂等键。 */
function ChatLauncher(props: { target: TutorTarget; back?: boolean; initialDraft?: string }) {
  const [generation, setGeneration] = useState(0);
  const targetKey = JSON.stringify(props.target);
  const target = useMemo<TutorTarget>(
    () => generation > 0 ? { kind: "general" } : props.target,
    // 父级可能每次渲染都创建同值对象；同一目标不能因此重复建会话。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [generation, targetKey],
  );
  return (
    <ChatSession
      key={generation}
      {...props}
      target={target}
      initialDraft={generation > 0 ? "" : props.initialDraft}
      onNewConversation={() => setGeneration((value) => value + 1)}
    />
  );
}

function ChatSession({
  target,
  back = false,
  initialDraft = "",
  onNewConversation,
}: {
  target: TutorTarget;
  back?: boolean;
  initialDraft?: string;
  onNewConversation: () => void;
}) {
  const { child, refreshTasks } = useStudy();
  const { colors } = useTheme();
  const router = useRouter();
  const session = useTutorSession(child.id, target);
  const conversation = useTutorConversation(child.id, session.sessionId);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [draft, setDraft] = useState(initialDraft);
  const [pendingImage, setPendingImage] = useState<{ imageId: string; uri: string } | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  // 输入模式：text = 键盘打字；voice = 按住说话（豆包/微信式）
  const [voiceMode, setVoiceMode] = useState<"text" | "voice">("text");

  const voice = useVoiceInput(child.id);
  // 胶囊右侧按钮的切换依据：有文字或已选图片时显示发送，否则显示麦克风
  const hasContent = draft.trim().length > 0 || pendingImage !== null;
  // 按住后上移超过阈值就算取消：松手时不转写，录音直接丢掉
  const pressStartYRef = useRef(0);
  const cancelPendingRef = useRef(false);
  const [cancelPending, setCancelPending] = useState(false);

  // 自动朗读：全局开关（落盘，解惑/求助共用），打开后小书童每条新回复自动念出来
  const [autoRead, setAutoRead] = useState(false);
  const [autoReadReady, setAutoReadReady] = useState(false);
  const autoReadDoneRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    void loadAutoRead().then((enabled) => {
      setAutoRead(enabled);
      setAutoReadReady(true);
    });
  }, []);
  const toggleAutoRead = useCallback(() => {
    setAutoRead((current) => {
      const next = !current;
      void saveAutoRead(next);
      // 关掉的同时停掉正在念的声音：开关要立即生效
      if (!next) void Speech.stop();
      return next;
    });
    setSpeakingId(null);
  }, []);

  // 离开页面就停朗读，别让声音跟着孩子走到别的页面
  useEffect(
    () => () => {
      void Speech.stop();
    },
    [],
  );

  const thinking = conversation.replyStatus === "PROCESSING";
  const lastChild = [...conversation.messages].reverse().find((message) => message.role === "CHILD") ?? null;
  // 半成品由 hook 独立持有（BUG-003）：它比「服务端还在 PROCESSING」活得更久一点，
  // 一直挂到正式消息进了列表为止，避免清空 → 重挂的闪动。
  const partial = conversation.streamingReply;
  const streaming = partial !== null && lastChild !== null && partial.childMessageId === lastChild.messageId;
  const messages: TutorMessageView[] = streaming && (partial.text || partial.fullSolution)
    ? [...conversation.messages, {
        messageId: `stream-${partial.childMessageId}`,
        sessionId: lastChild.sessionId,
        role: "ASSISTANT",
        text: partial.text,
        fullSolution: partial.fullSolution || undefined,
        imageId: null,
        imageUrl: null,
        stillStuck: false,
        speakable: false,
        createdAt: lastChild.createdAt,
      }]
    : conversation.messages;
  /** 哪些消息是「生成中的半成品」：只用纯文本画，不进 WebView（S8 拍板 #12 的原方案）。 */
  const streamingIds = new Set(streaming ? [`stream-${partial.childMessageId}`] : []);
  const lastMessage = messages.at(-1) ?? null;
  const replyFailed = conversation.replyStatus === "FAILED";
  // 只有「刚给完引导」的那一条才出「还是不会」：已经在解法上再问就是重复要求；
  // 学情分析/闲聊/拒答后面接「还是不会」没有对象，也给不出解法
  const canPushForSolution =
    !!lastMessage &&
    lastMessage.role === "ASSISTANT" &&
    !lastMessage.fullSolution &&
    !thinking &&
    answerableIntent(lastMessage.intent);

  // 宽屏常驻左侧「最近的对话」栏（决策 11）：栏位可见时不必再点页头开关；
  // 宽度不足 1200dp 时收起栏位，入口退回页头那个按钮。
  const expanded = useExpandedForm();
  const showHistoryColumn = useSideColumn(1200) && target.kind === "general";

  // 空态才拉历史：有对话时它只是噪音，也白白多一次请求；打开历史面板或常驻栏可见时随时可拉
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useTutorHistory(
    child.id,
    target.kind === "general" && (historyOpen || showHistoryColumn) && session.phase === "ready",
    session.sessionId,
  );

  const header = useMemo(() => describeHeader(target, session.detail?.taskTitle ?? null), [target, session.detail?.taskTitle]);

  const scrollToEnd = useCallback(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, []);

  // 只有孩子本来就贴在底部时才跟着新内容走。
  // 否则：WebView 量完高度回传会改内容尺寸，孩子正在往上翻历史时会被一直拽回底部（真机走查踩到）
  const pinnedToEndRef = useRef(true);
  const rememberScrollPosition = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    pinnedToEndRef.current =
      contentOffset.y + layoutMeasurement.height >= contentSize.height - 32;
  }, []);

  const send = useCallback(
    async (payload: { text?: string; stillStuck?: boolean }) => {
      // 孩子自己发的消息一定要看得见：把人从历史里拉回底部
      pinnedToEndRef.current = true;
      const sent = await conversation.send({
        ...payload,
        ...(pendingImage ? { imageId: pendingImage.imageId } : {}),
      });
      // 只有真发出去才清掉图片：失败要让孩子重发同一张，而不是重新拍
      if (sent) setPendingImage(null);
      return sent;
    },
    [conversation, pendingImage],
  );

  /** 听写卡片（S13）：拿词表快照建任务后直接进听写页；候选先取词表再建。 */
  const startDictationTask = useCallback(
    async (request: CreateDictationTaskRequest, options?: { shuffle?: boolean }) => {
      try {
        const words =
          request.words.length > 0
            ? request.words
            : // 对话说的是哪种就听哪种：kind 随候选一路传到词表接口，不传才会拿到混排全量。
              (await fetchDictationWordlist(child.id, request.sectionId, request.kind)).words
                // 服务端已限定可听写词条，这里再防御一层，避免未来枚举扩展混进快照。
                .filter((word) => word.kind === undefined || ["WORD", "PHRASE", "SENTENCE"].includes(word.kind))
                .map((word) => ({
                  entryId: word.entryId,
                  word: word.word,
                  meaning: word.meaning,
                  kind: word.kind as "WORD" | "PHRASE" | "SENTENCE" | undefined,
                }));
        const created = await createDictationTask(child.id, { ...request, words, standalone: true });
        void refreshTasks();
        router.push(options?.shuffle ? `/dictation/${created.taskId}?order=random` : `/dictation/${created.taskId}`);
      } catch (error) {
        // 点卡片不能静默降级成聊天消息，否则孩子以为按钮失效且无法重试。
        Alert.alert("暂时没能开始听写", describeApiError(error));
      }
    },
    [child.id, refreshTasks, router],
  );

  const onSubmit = useCallback(async () => {
    const text = draft.trim();
    if ((!text && !pendingImage) || conversation.sending) return;
    setDraft("");
    const sent = await send(text ? { text } : {});
    // 发失败就把这句话放回输入框：一次网络抖动不该让孩子的输入消失
    if (!sent) setDraft(text);
  }, [conversation.sending, draft, pendingImage, send]);

  // 输入框左侧是「拍照搜题」入口：进自绘拍照页（快门拍题 / 相册选图），
  // 相机页拍完/选完 replace 到编辑页，压缩与上传都延到编辑页「完成」时做
  const openCamera = useCallback(() => {
    router.push({ pathname: "/chat-camera", params: { childId: child.id } });
  }, [child.id, router]);

  // 从编辑页回来时接住交接的待发图（holder 取走即清）
  useFocusEffect(
    useCallback(() => {
      const handedOver = takeChatImage();
      if (handedOver) setPendingImage(handedOver);
    }, []),
  );

  /** 念一条消息（剥公式后）：手动点击和自动朗读共用这一个入口 */
  const speakMessage = useCallback(async (message: TutorMessageView) => {
    await Speech.stop();
    const spoken = toSpeakableText(
      [message.text, message.fullSolution ?? ""].filter(Boolean).join("\n\n"),
    );
    if (!spoken) return;
    setSpeakingId(message.messageId);
    Speech.speak(spoken, {
      language: "zh-CN",
      onDone: () => setSpeakingId(null),
      onStopped: () => setSpeakingId(null),
      onError: () => setSpeakingId(null),
    });
  }, []);

  const toggleSpeak = useCallback(
    async (message: TutorMessageView) => {
      if (speakingId === message.messageId) {
        await Speech.stop();
        setSpeakingId(null);
        return;
      }
      await speakMessage(message);
    },
    [speakMessage, speakingId],
  );

  // 自动朗读：开关打开时，小书童每条新回复完成后念一次；手动点过的不重复
  useEffect(() => {
    if (!autoRead || thinking) {
      return;
    }
    const last = messages.at(-1);
    if (!last || last.role !== "ASSISTANT" || autoReadDoneRef.current.has(last.messageId)) {
      return;
    }
    autoReadDoneRef.current.add(last.messageId);
    void speakMessage(last);
  }, [autoRead, messages, speakMessage, thinking]);

  // 输入区放 Screen 的 footer：贴着屏幕底部，消息列表占据剩余空间
  const inputBar = (
        <View style={{ gap: 6 }}>
          {pendingImage ? (
            <Row style={{ gap: 10 }}>
              <Image source={{ uri: pendingImage.uri }} style={{ width: 44, height: 44, borderRadius: 8 }} />
              <TextAction title="移除图片" onPress={() => setPendingImage(null)} />
            </Row>
          ) : null}

          {voiceMode === "voice" && (voice.phase === "recording" || voice.phase === "transcribing") ? (
            // 录音浮层：按下才出现；松手后转写期间显示「识别中」，
            // 上移时声波冻结变红（取消），提示随时可改口。
            // 注意：moti 在新架构（Fabric）下此场景会崩「Text strings」，
            // 声波柱用上面的 VoiceBar（reanimated sharedValue）实现。
            <View
              style={{
                borderWidth: 1,
                borderColor: colors.outlineVariant,
                borderRadius: 16,
                backgroundColor: colors.primaryContainer,
                paddingVertical: 14,
                alignItems: "center",
                gap: 10,
              }}
            >
              <Row style={{ height: 28, alignItems: "center", gap: 4 }}>
                {[0, 1, 2, 3, 4, 5, 6].map((bar) => (
                  <VoiceBar
                    key={bar}
                    index={bar}
                    active={voice.phase === "recording" && !cancelPending}
                    color={cancelPending ? colors.error : colors.primary}
                  />
                ))}
              </Row>
              <Label size={12} bold color={cancelPending ? colors.error : colors.onPrimaryContainer}>
                {voice.phase === "transcribing"
                  ? "识别中…"
                  : cancelPending
                    ? "松开取消"
                    : `松手发送 · 上移取消 · ${voice.seconds}s`}
              </Label>
            </View>
          ) : null}

          <Row
            style={{
              borderWidth: 1,
              borderColor: voiceMode === "voice" && voice.phase === "recording" ? colors.primary : colors.outlineVariant,
              borderRadius: 22,
              backgroundColor: colors.surface,
              paddingLeft: 4,
              paddingRight: 6,
              gap: 2,
              alignItems: "flex-end",
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="拍照搜题"
              onPress={openCamera}
              style={({ pressed }) => ({
                width: 38,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Icon name="camera-outline" size={22} color={colors.onSurfaceVariant} />
            </Pressable>
            {voiceMode === "voice" ? (
              // 按住说话（微信式）：按下即录、松手直接发送；没识别到不发送；上移松手取消
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="按住说话"
                onPressIn={async (event) => {
                  pressStartYRef.current = event.nativeEvent.pageY;
                  cancelPendingRef.current = false;
                  setCancelPending(false);
                  // 没开始（权限被拒/设备异常）就退回打字模式，错误在胶囊下方说明
                  const started = await voice.start();
                  if (!started) {
                    setVoiceMode("text");
                  }
                }}
                onTouchMove={(event) => {
                  if (!cancelPendingRef.current && pressStartYRef.current - event.nativeEvent.pageY > 60) {
                    cancelPendingRef.current = true;
                    setCancelPending(true);
                  }
                }}
                onTouchEnd={() => {
                  const wasCancel = cancelPendingRef.current;
                  cancelPendingRef.current = false;
                  setCancelPending(false);
                  if (voice.phase !== "recording") {
                    return;
                  }
                  void (async () => {
                    if (wasCancel) {
                      // 上移取消：录音直接丢掉，不转写不发送
                      await voice.cancel();
                      return;
                    }
                    const spoken = await voice.finish();
                    // 没识别到（空/转写失败）：不发送，留在语音模式让孩子重说
                    if (!spoken) {
                      return;
                    }
                    const sent = await send({ text: spoken });
                    if (!sent) {
                      // 发送失败：文本放回输入框切回打字，孩子改完手动发，一句话也不丢
                      setDraft(spoken);
                      setVoiceMode("text");
                    }
                  })();
                }}
                style={({ pressed }) => ({
                  flex: 1,
                  height: 44,
                  marginVertical: 2,
                  borderRadius: 20,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: pressed ? colors.primaryContainer : colors.surfaceContainerLowest,
                })}
              >
                <Label size={14} bold color={voice.phase === "recording" ? colors.primary : colors.onSurface}>
                  {voice.phase === "transcribing" ? "正在识别…" : "按住说话"}
                </Label>
              </Pressable>
            ) : (
              <Field
                multiline
                value={draft}
                onChangeText={setDraft}
                placeholder={voice.phase === "transcribing" ? "正在把录音转成文字…" : "写下你的问题…"}
                editable={voice.phase !== "transcribing"}
                style={{
                  flex: 1,
                  minHeight: 44,
                  maxHeight: 110,
                  paddingVertical: 11,
                  fontSize: 14,
                  borderWidth: 0,
                  backgroundColor: "transparent",
                }}
              />
            )}
            {voiceMode === "voice" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="切回键盘输入"
                hitSlop={6}
                onPress={() => {
                  if (voice.phase === "recording") void voice.cancel();
                  setVoiceMode("text");
                }}
                style={({ pressed }) => ({
                  width: 38,
                  height: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Icon name="text-outline" size={21} color={colors.onSurfaceVariant} />
              </Pressable>
            ) : hasContent ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="发送"
                disabled={conversation.sending}
                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                onPress={() => void onSubmit()}
                style={({ pressed }) => ({
                  width: 34,
                  height: 34,
                  marginBottom: 5,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 17,
                  backgroundColor: colors.primaryContainer,
                  opacity: conversation.sending ? 0.45 : pressed ? 0.7 : 1,
                })}
              >
                <Icon name="arrow-up" size={19} color={colors.onPrimaryContainer} />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="语音输入"
                hitSlop={6}
                onPress={async () => {
                  if (!voice.supported) {
                    void voice.clearError();
                    return;
                  }
                  // 权限在这里预请求：授权弹窗绝不能出现在按住说话期间，
                  // 否则授权回来时手指早松开了，录音却继续挂着
                  const granted = await voice.ensurePermission();
                  if (granted) {
                    setVoiceMode("voice");
                  }
                }}
                style={({ pressed }) => ({
                  width: 38,
                  height: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Icon name="mic-outline" size={21} color={colors.onSurfaceVariant} />
              </Pressable>
            )}
          </Row>

          {!voice.supported ? (
            <Label size={10} muted>
              网页版不支持录音，请在手机上按住说话，或直接打字。
            </Label>
          ) : null}
          {voice.error ? (
            <Label size={10} muted>
              {voice.error}
            </Label>
          ) : null}
          {conversation.sendError ? (
            <Row style={{ gap: 10, alignItems: "center" }}>
              <Label size={10} muted style={{ flex: 1 }}>
                {conversation.sendError}
              </Label>
              <TextAction title="知道了" onPress={conversation.clearSendError} />
            </Row>
          ) : null}
        </View>
  );

  return (
    // SDK 54 起 Android 默认 edge-to-edge，adjustResize 不再压缩窗口，
  // 键盘避让必须显式指定 behavior（edge-to-edge 官方建议 Android 也用 padding）。
  <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <Screen
        back={back}
        scroll={false}
        footer={inputBar}
        maxContentWidth={showHistoryColumn ? 1400 : 820}
      >
        <PageHeader
          title={target.kind === "focus" ? header.titleLines[0] : "解惑"}
          subtitle={header.subtitle}
          actions={
            <Row style={{ gap: 8 }}>
              {autoReadReady ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={autoRead ? "关闭自动朗读" : "开启自动朗读"}
                  hitSlop={6}
                  onPress={toggleAutoRead}
                  style={({ pressed }) => ({
                    width: 44,
                    height: 44,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderRadius: 22,
                    borderColor: autoRead ? colors.primary : colors.outlineVariant,
                    backgroundColor: autoRead ? colors.primaryContainer : colors.surface,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Icon
                    name={autoRead ? "volume-high" : "volume-mute"}
                    size={20}
                    color={autoRead ? colors.primary : colors.onSurfaceVariant}
                  />
                </Pressable>
              ) : null}
              {target.kind !== "focus" ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="新对话"
                    hitSlop={6}
                    onPress={onNewConversation}
                    style={({ pressed }) => ({
                      height: 44,
                      width: expanded ? undefined : 44,
                      paddingHorizontal: expanded ? 16 : 0,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      borderRadius: 12,
                      backgroundColor: colors.onSurface,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <Icon name="add" size={20} color="#FFFFFF" />
                    {expanded ? (
                      <Label size={14} bold color="#FFFFFF">
                        新对话
                      </Label>
                    ) : null}
                  </Pressable>
                  {target.kind === "general" && !showHistoryColumn ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="以前的对话"
                      hitSlop={6}
                      onPress={() => setHistoryOpen((current) => !current)}
                      style={({ pressed }) => ({
                        width: 44,
                        height: 44,
                        alignItems: "center",
                        justifyContent: "center",
                        borderWidth: 1,
                        borderRadius: 22,
                        borderColor: historyOpen ? colors.primary : colors.outlineVariant,
                        backgroundColor: historyOpen ? colors.primaryContainer : colors.surface,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Icon
                        name="time-outline"
                        size={20}
                        color={historyOpen ? colors.primary : colors.onSurfaceVariant}
                      />
                    </Pressable>
                  ) : null}
                </>
              ) : null}
            </Row>
          }
        />

        <View style={{ flex: 1, minHeight: 0, flexDirection: showHistoryColumn ? "row" : "column", gap: 20 }}>
          {showHistoryColumn ? (
            <View style={{ width: 256, minWidth: 0 }}>
              <Panel style={{ flex: 1, padding: 12, gap: 6 }}>
                <SessionHistory history={history} />
              </Panel>
            </View>
          ) : null}
          <ConversationPanel framed={showHistoryColumn}>
        {session.phase === "failed" && (
          <Notice
            title={session.error || "这个对话没打开"}
            detail="对话还没建立，你的专注和任务都没受影响。"
            actions={
              <>
                <TextAction title="再试一次" onPress={session.retry} />
                {back ? <TextAction title="返回" onPress={() => undefined} /> : null}
              </>
            }
          />
        )}

        {(session.phase === "loading" || conversation.phase === "loading") && (
          <Row style={{ gap: 8, paddingVertical: 8 }}>
            <ActivityIndicator color={colors.onSurfaceVariant} />
            <Label size={11} muted>
              正在打开对话…
            </Label>
          </Row>
        )}

        {conversation.phase === "failed" && (
          <Notice
            title={conversation.error || "对话没读出来"}
            detail="刚才的消息不会丢，重新加载一下就好。"
            actions={<TextAction title="重新加载" onPress={session.retry} />}
          />
        )}

        {session.phase !== "failed" && conversation.phase !== "failed" && (
          <>
            {!showHistoryColumn && historyOpen && target.kind === "general" ? <SessionHistory history={history} /> : null}

            {session.phase === "ready" && messages.length === 0 && !thinking && !conversation.sending ? (
              target.kind === "focus" ? <EmptyHint /> : <ChatWelcome />
            ) : null}

            {conversation.hasEarlier && (
              <Row style={{ justifyContent: "center", paddingVertical: 6 }}>
                <TextAction
                  title={conversation.loadingEarlier ? "正在取更早的消息…" : "看更早的消息"}
                  disabled={conversation.loadingEarlier}
                  onPress={() => void conversation.loadEarlier()}
                />
              </Row>
            )}

            <ScrollView
              ref={scrollRef}
              accessibilityLabel="解惑对话"
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              onScroll={rememberScrollPosition}
              scrollEventThrottle={16}
              onContentSizeChange={() => {
                if (pinnedToEndRef.current) scrollToEnd();
              }}
              style={{ flex: 1 }}
              contentContainerStyle={{
                flexGrow: 1,
                justifyContent: messages.length ? "flex-start" : "center",
                gap: 12,
                paddingVertical: 12,
                borderTopWidth: 1,
                borderTopColor: colors.outlineVariant,
              }}
            >
              {conversation.phase === "idle" && !session.sessionId ? (
                <View style={{ alignItems: "center", paddingHorizontal: 24 }}>
                  <Label size={11} muted style={{ textAlign: "center", maxWidth: 360, lineHeight: 18 }}>
                    {child.id ? "正在打开对话…" : "先到「我的」页添加孩子档案，我们就可以开始聊了。"}
                  </Label>
                </View>
              ) : null}

              {messages.map((message, index) => (
                <MessageBubble
                  key={message.messageId}
                  message={message}
                  streaming={streamingIds.has(message.messageId)}
                  renewAnimation={async () => {
                    const next = messages[index + 1];
                    const previous = messages[index - 1];
                    const options = next ? { beforeMessageId: next.messageId, limit: 1 } : previous ? { afterMessageId: previous.messageId, limit: 1 } : {};
                    let page = await listTutorMessages(child.id, message.sessionId, options);
                    for (;;) {
                      const found = page.items.find(item => item.messageId === message.messageId);
                      if (found?.animationCard) return found.animationCard.url;
                      if (found || !page.previousCursor || page.items[0]?.messageId <= message.messageId) throw new Error('动画不可用');
                      page = await listTutorMessages(child.id, message.sessionId, { beforeMessageId: page.previousCursor });
                    }
                  }}
                  childName={child.name}
                  speaking={speakingId === message.messageId}
                  onToggleSpeak={() => void toggleSpeak(message)}
                  onPickOption={(excerpt) => void send({ text: `上次那道「${excerpt}」我还是不会` })}
                  onDictationCard={(card) => void startDictationTask(card)}
                  onDictationWordCard={(card, words, shuffle) =>
                    void startDictationTask(
                      {
                        materialId: "",
                        materialTitle: card.source === "CONVERSATION" ? "对话词表" : card.source === "PHOTO" ? "照片听写" : "教辅词条",
                        // 拍照来源 sectionId=photo:<消息 id>；教辅词条级=words:（勾选哈希由任务服务补，勾选变了就是新任务）
                        sectionId: card.sectionId,
                        // 任务页只显示冻结进任务的那几个词：取消勾选后卡面总数要对上，不然写着 2 个却只列 1 个
                        sectionLabel: labelForSelectedWords(card, words.length),
                        ...(card.kind === "WORD" || card.kind === "PHRASE" || card.kind === "SENTENCE" ? { kind: card.kind } : {}),
                        words,
                      },
                      { shuffle },
                    )
                  }
                  onDictationCandidate={(materialId, materialTitle, sectionId, sectionLabel, entryCount, kind) =>
                    void startDictationTask({
                      materialId,
                      materialTitle,
                      sectionId,
                      sectionLabel,
                      // MIXED=没说听什么类型 → 词表接口不传 kind，拿混排全量
                      kind: kind === "MIXED" ? undefined : kind,
                      words: [],
                    })
                  }
                  failed={message.messageId === lastChild?.messageId && replyFailed}
                  onRetry={() => void conversation.retryReply(message.messageId)}
                  retrying={conversation.sending}
                />
              ))}

              {/* S18 动画卡就绪轻提示（拍板 #13）：卡在后补，先给一句话告知；点击或下次发送后消失 */}
              {conversation.animationReadyHint ? (
                <Row style={{ justifyContent: "center", paddingVertical: 4 }}>
                  <TextAction
                    title={`🎬 ${conversation.animationReadyHint}`}
                    onPress={conversation.clearAnimationReadyHint}
                  />
                </Row>
              ) : null}

              {conversation.pendingText ? (
                <Bubble role="CHILD" label={child.name}>
                  <Label size={13} muted>
                    {conversation.pendingText}
                  </Label>
                  <Label size={10} muted>
                    正在发出去…
                  </Label>
                </Bubble>
              ) : null}

              {thinking && !partial && (
                <Bubble role="ASSISTANT" label="小书童">
                  <Row style={{ gap: 8 }}>
                    <ActivityIndicator color={colors.onSurfaceVariant} />
                    <Label size={13} muted>
                      正在想…
                    </Label>
                  </Row>
                  {conversation.slow ? (
                    <Label size={10} muted>
                      这个问题要久一点，还在生成；你可以先歇一会儿再看。
                    </Label>
                  ) : null}
                </Bubble>
              )}

              {canPushForSolution && (
                <Row style={{ justifyContent: "flex-start", paddingLeft: 2 }}>
                  <TextAction
                    title="还是不会，看完整解法"
                    disabled={conversation.sending}
                    onPress={() => void send({ stillStuck: true })}
                  />
                </Row>
              )}
            </ScrollView>
          </>
        )}
          </ConversationPanel>
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

/** 对话列容器：宽屏带历史栏时套原型面板，窄屏满宽，避免手机上多一层边距。 */
function ConversationPanel({
  framed,
  children,
}: React.PropsWithChildren<{ framed: boolean }>) {
  return framed ? (
    <Panel style={{ flex: 1, minWidth: 0, padding: 12 }}>{children}</Panel>
  ) : (
    <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
  );
}

/** 顶部文案：三种入口的措辞不同，别让孩子以为走错了地方。 */
function describeHeader(target: TutorTarget, taskTitle: string | null) {
  if (target.kind === "focus") {
    return {
      section: "专注求助",
      eyebrow: "单题对话 · 一起把这道题想明白",
      titleLines: ["一起，把题想明白。"],
      subtitle: taskTitle ?? target.taskTitle,
    };
  }
  if (target.kind === "resume") {
    return {
      section: "解惑",
      eyebrow: "之前的对话 · 换个手机也能找回来",
      titleLines: ["接着上次说。"],
      subtitle: "看完可以接着问，之前的记录都在服务端。",
    };
  }
  return {
    section: "解惑",
    eyebrow: "小书童 / 一起想一步",
    titleLines: ["今天，哪里卡住了？"],
    subtitle: "不急着看答案，先说说你已经知道什么。",
  };
}

/** 空对话的落点提示：原型放在对话区正中，孩子一进来就知道可以说什么。 */
function ChatWelcome() {
  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 28 }}>
      <Label size={22} bold style={{ textAlign: "center" }}>
        今天，哪里卡住了？
      </Label>
      <Label size={13} muted style={{ textAlign: "center" }}>
        不急着看答案，先说说你已经知道什么。
      </Label>
    </View>
  );
}

function EmptyHint() {
  return (
    <View style={{ paddingVertical: 6 }}>
      <Label size={11} muted>说说这道题卡在哪一步，我们一起看。</Label>
    </View>
  );
}

/**
 * 以前的对话：从服务端拉最近 5 条，点一条续开。
 * 取不到就说取不到——「没有历史」和「没读出来」是两件事。
 */
function SessionHistory({ history }: { history: ReturnType<typeof useTutorHistory> }) {
  const { colors } = useTheme();
  const router = useRouter();
  if (history.phase === "idle") return null;
  return (
    <View style={{ gap: 6, paddingTop: 4 }}>
      <Label size={11} muted>
        最近的对话
      </Label>
      {history.phase === "loading" ? (
        <Label size={10} muted>
          正在取…
        </Label>
      ) : null}
      {history.phase === "failed" ? (
        <Row style={{ gap: 12, alignItems: "center" }}>
          <Label size={10} muted style={{ flex: 1 }}>
            最近的对话没读出来：{history.error}
          </Label>
          <TextAction title="重试" onPress={history.reload} />
        </Row>
      ) : null}
      {history.phase === "ready" && history.items.length === 0 ? (
        <Label size={10} muted>
          还没有别的对话。
        </Label>
      ) : null}
      {history.items.map((item) => (
        <Pressable
          key={item.sessionId}
          accessibilityRole="button"
          accessibilityLabel={`继续对话：${item.title}`}
          onPress={() =>
            router.push({ pathname: "/tutor", params: { sessionId: item.sessionId } })
          }
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            paddingVertical: 7,
            borderBottomWidth: 1,
            borderBottomColor: colors.outlineVariant,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Label size={11} numberOfLines={1} style={{ flex: 1 }}>
            {item.title}
          </Label>
          <Label size={10} muted>
            {item.lastMessageAt.slice(5, 10)}
          </Label>
        </Pressable>
      ))}
    </View>
  );
}

function Notice({
  title,
  detail,
  actions,
}: {
  title: string;
  detail?: string;
  actions?: React.ReactNode;
}) {
  return (
    <View style={{ gap: 6, paddingVertical: 10 }}>
      <Label size={13} bold>
        {title}
      </Label>
      {detail ? (
        <Label size={11} muted>
          {detail}
        </Label>
      ) : null}
      {actions ? <Row style={{ gap: 18, flexWrap: "wrap" }}>{actions}</Row> : null}
    </View>
  );
}

function Bubble({
  role,
  label,
  children,
  wide = false,
}: {
  role: "CHILD" | "ASSISTANT";
  label: string;
  children: React.ReactNode;
  /** 装富文本（WebView/iframe）或题图时要固定宽度，见下方注释 */
  wide?: boolean;
}) {
  const { colors } = useTheme();
  const isChild = role === "CHILD";
  return (
    <View
      style={{
        alignSelf: isChild ? "flex-end" : "flex-start",
        // 纯文字气泡按内容收缩（短句不该撑成一个满宽盒子）。
        // 但装 WebView/iframe 或题图时必须给确定宽度：内容宽度要由容器决定，
        // 容器又按内容收缩 —— 两边互相等对方，真机上就塌成了 170px 的窄栏。
        ...(wide ? { width: "88%" } : { maxWidth: "88%" }),
        padding: 12,
        gap: 7,
        borderWidth: 1,
        borderColor: colors.outlineVariant,
        borderTopLeftRadius: 14,
        borderTopRightRadius: 14,
        borderBottomLeftRadius: isChild ? 14 : 5,
        borderBottomRightRadius: isChild ? 5 : 14,
        backgroundColor: isChild ? colors.surfaceContainerHigh : colors.surfaceContainerLowest,
      }}
    >
      <Label size={10} muted>
        {label}
      </Label>
      {children}
    </View>
  );
}

/** 任务标题用的来源说明：按本次勾选数改写卡面里的「N 个词」（勾选只作用于本次，任务只冻结选中的词）。 */
function labelForSelectedWords(card: DictationWordCard, selectedCount: number): string {
  if (card.source === "PHOTO") return `这张照片里的 ${selectedCount} 个词`;
  return card.sourceLabel.replace(/\d+ 个词/, `${selectedCount} 个词`);
}

/**
 * 联网查资料的来源（2026-12-07，2026-12-08 改为不跳转）：只列出来源，不打开任何外部页面。
 *
 * 为什么不做成可点链接：孩子会顺着点出去看动画、逛别的网站，而这些网页没有经过儿童内容过滤。
 * 要核对内容由家长自己在电脑上查——所以这里连链接地址都不显示，只给站点名和标题。
 */
function WebSourceLinks({ sources }: { sources: NonNullable<TutorMessageView["webSources"]> }) {
  return (
    <View style={{ gap: 4 }}>
      <Label size={10} muted>
        来源（小书童按这些网页整理，家长可以在电脑上核对）
      </Label>
      {sources.map((source) => (
        <Label key={source.url} size={11} numberOfLines={1}>
          {source.siteName ? `${source.siteName} · ` : ""}
          {source.title}
        </Label>
      ))}
    </View>
  );
}

function MessageBubble({
  message,
  streaming = false,
  childName,
  speaking,
  onToggleSpeak,
  onPickOption,
  renewAnimation,
  onDictationCard,
  onDictationCandidate,
  onDictationWordCard,
  failed,
  onRetry,
  retrying,
}: {
  message: TutorMessageView;
  /** 生成中的半成品：只画纯文本，不进 WebView（BUG-003：半截 Markdown/LaTeX 会让 WebView 有高度无文字） */
  streaming?: boolean;
  childName: string;
  renewAnimation: () => Promise<string>;
  speaking: boolean;
  onToggleSpeak: () => void;
  onPickOption: (excerpt: string) => void;
  // S14 混排：MIXED 时不传 kind（建任务时缺省 WORD，词条各自带类型）
  onDictationCard: (card: DictationCard & { kind?: "WORD" | "PHRASE" | "SENTENCE" }) => void;
  // 词条级确认卡（S26）：勾选只作用于本次，不写回会话
  onDictationWordCard: (card: DictationWordCard, words: DictationWordSnapshot[], shuffle: boolean) => void;
  onDictationCandidate: (
    materialId: string,
    materialTitle: string,
    sectionId: string,
    sectionLabel: string,
    entryCount: number,
    // 候选携带对话口径的听写类型（S14）：MIXED=混排
    kind: "WORD" | "PHRASE" | "SENTENCE" | "MIXED",
  ) => void;
  failed: boolean;
  onRetry: () => void;
  retrying: boolean;
}) {
  const isChild = message.role === "CHILD";
  const childHasFormula = isChild && !message.stillStuck && /\$|\\[([]/.test(message.text);
  // 动画步骤表（S34）：没有步骤表就是空数组，下面的步骤行与兜底文案都按它判断。
  const animationSteps = animationStepLines(message.animationProgress);
  // 孩子点了「还是不会」就是要解法：直接展开，别让他为了看答案再点一次
  const [showSolution, setShowSolution] = useState(Boolean(message.fullSolution));
  const hadSolution = useRef(Boolean(message.fullSolution));
  useEffect(() => {
    if (message.fullSolution && !hadSolution.current) {
      setShowSolution(true);
      hadSolution.current = true;
    }
  }, [message.fullSolution]);
  const router = useRouter();
  // 词条级确认卡（S26）：默认全选、顺序播放；取消勾选与打乱顺序只影响本次建任务，不写回会话
  const [unselectedWords, setUnselectedWords] = useState<Set<string>>(new Set());
  const [shuffleWords, setShuffleWords] = useState(false);
  const wordCard = message.dictationWordCard;
  const selectedWords = (wordCard?.words ?? []).filter((word) => !unselectedWords.has(word.entryId));
  const toggleWord = (entryId: string) => {
    setUnselectedWords((current) => {
      const next = new Set(current);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  };

  return (
    <Bubble
      role={message.role}
      label={isChild ? childName : "小书童"}
      // 小书童的正文是富文本，孩子的气泡带题图时同样要确定宽度
      wide={!isChild || Boolean(message.imageUrl) || childHasFormula}
    >
      {message.imageUrl ? (
        <Image
          source={{ uri: message.imageUrl }}
          style={{ width: "100%", height: 160, borderRadius: 10 }}
          resizeMode="contain"
        />
      ) : null}

      {childHasFormula ? (
        <MathText size={14} text={message.text} />
      ) : isChild ? (
        <Label size={14} style={{ lineHeight: 22 }}>
          {message.stillStuck ? "还是不会，想看完整解法" : message.text}
        </Label>
      ) : streaming ? (
        <View style={{ gap: 6 }}>
          <Label size={14} style={{ lineHeight: 22 }}>
            {message.text}
          </Label>
          <Label size={10} muted>
            正在写…
          </Label>
        </View>
      ) : (
        <MarkdownText text={message.text} />
      )}

      {wordCard ? (
        <View style={{ gap: 6 }}>
          <Label size={10} muted>
            {wordCard.askFirst ? "这张照片里有一页词表，先核对一下" : "确认要听写的词，再点开始"}
          </Label>
          <View
            style={{
              borderWidth: 1,
              borderColor: "rgba(127,127,127,0.45)",
              borderRadius: 10,
              padding: 10,
              gap: 4,
            }}
          >
            <Label size={12} bold>
              {wordCard.sourceLabel}
            </Label>
            {wordCard.words.map((word) => {
              const checked = !unselectedWords.has(word.entryId);
              return (
                <Pressable
                  key={word.entryId}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={`听写词条：${word.word}`}
                  onPress={() => toggleWord(word.entryId)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2 }}
                >
                  <Label size={13}>{checked ? "☑" : "☐"}</Label>
                  <Label size={12} style={{ flex: 1 }}>
                    {word.word}
                    {word.meaning ? `  ${word.meaning}` : ""}
                  </Label>
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: shuffleWords }}
              accessibilityLabel="打乱顺序"
              onPress={() => setShuffleWords((current) => !current)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4, paddingBottom: 2 }}
            >
              <Label size={13}>{shuffleWords ? "☑" : "☐"}</Label>
              <Label size={12} muted={!shuffleWords}>
                打乱顺序
              </Label>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`开始听写：已选 ${selectedWords.length} 个词`}
              disabled={selectedWords.length === 0}
              onPress={() => onDictationWordCard(wordCard, selectedWords, shuffleWords)}
              style={({ pressed }) => ({
                marginTop: 4,
                borderWidth: 1,
                borderColor: "rgba(127,127,127,0.45)",
                borderRadius: 8,
                paddingVertical: 8,
                alignItems: "center",
                opacity: selectedWords.length === 0 ? 0.4 : pressed ? 0.7 : 1,
              })}
            >
              <Label size={12} bold>
                {selectedWords.length === 0 ? "至少留一个词" : `开始听写（已选 ${selectedWords.length} 个）`}
              </Label>
            </Pressable>
          </View>
        </View>
      ) : null}

      {message.dictationCard && message.dictationCard.kind !== "POINT" ? (
        <View style={{ gap: 6 }}>
          <Label size={10} muted>
            词表找到了，点卡片开始听写
          </Label>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`开始听写：${message.dictationCard.sectionLabel}`}
            onPress={() => {
              const card = message.dictationCard!;
              // MIXED 时不带 kind（服务端缺省 WORD，词句类型已在每条 words[].kind 里）
              const kind = card.kind === "MIXED" ? undefined : card.kind;
              onDictationCard({ ...card, kind: kind as "WORD" | "PHRASE" | "SENTENCE" });
            }}
            style={({ pressed }) => ({
              borderWidth: 1,
              borderColor: "rgba(127,127,127,0.45)",
              borderRadius: 10,
              padding: 10,
              gap: 2,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Label size={13} bold>
              {message.dictationCard.sectionLabel}
            </Label>
            <Label size={10} muted>
              《{message.dictationCard.materialTitle}》 · {message.dictationCard.words.length} {dictationKindUnit(message.dictationCard.kind)}
            </Label>
          </Pressable>
        </View>
      ) : null}

      {message.dictationCandidates?.length ? (
        <View style={{ gap: 6 }}>
          <Label size={10} muted>
            同名板块有好几份，点一份开始听写
          </Label>
          {message.dictationCandidates.map((candidate) => (
            <Pressable
              key={candidate.sectionId}
              accessibilityRole="button"
              accessibilityLabel={`选择听写：${candidate.materialTitle} ${candidate.sectionLabel}`}
              onPress={() =>
                onDictationCandidate(
                  candidate.materialId,
                  candidate.materialTitle,
                  candidate.sectionId,
                  candidate.sectionLabel,
                  candidate.entryCount,
                  candidate.kind,
                )
              }
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: "rgba(127,127,127,0.45)",
                borderRadius: 10,
                padding: 8,
                gap: 2,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Label size={12} bold>
                {candidate.sectionLabel}
              </Label>
              <Label size={10} muted>
                《{candidate.materialTitle}》 · {candidate.entryCount} {dictationKindUnit(candidate.kind)}
              </Label>
            </Pressable>
          ))}
        </View>
      ) : null}

      {message.clarificationOptions?.length ? (
        <View style={{ gap: 6 }}>
          <Label size={10} muted>
            这几道有点像，点一下是哪一道
          </Label>
          {message.clarificationOptions.map((option) => (
            <Pressable
              key={option.mistakeId}
              accessibilityRole="button"
              accessibilityLabel={`选择错题：${option.questionExcerpt}`}
              onPress={() => onPickOption(option.questionExcerpt)}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: "rgba(127,127,127,0.45)",
                borderRadius: 10,
                padding: 8,
                gap: 2,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <MathText size={12} text={option.questionExcerpt} />
              <Label size={10} muted>
                {option.knowledgePointLabel}
              </Label>
            </Pressable>
          ))}
        </View>
      ) : null}

      {message.webSources?.length ? <WebSourceLinks sources={message.webSources} /> : null}

      {message.fullSolution ? (
        <View style={{ gap: 6 }}>
          <TextAction
            title={showSolution ? "收起完整解法" : "再看完整解法"}
            onPress={() => setShowSolution((value) => !value)}
          />
          {showSolution ? <MarkdownText text={message.fullSolution} /> : null}
        </View>
      ) : null}

      {/* S18 动画卡（拍板 #13）：同一条回应消息上后补，有就挂，没有向后兼容 */}
      {message.animationCard ? <AnimationCard card={message.animationCard} renew={renewAnimation} /> : null}
      {/* 制作中报做到哪一步、没做成说个原因（拍板 #17、S34）：进度随 2.5 秒轮询原地更新这条消息。
          步骤表按「解题 → 写页面 → 跑页面 → 核对结论」逐行列出，每行带状态；没做成时步骤表也留着，
          孩子要看得见是哪一步没通过。没有步骤表（老消息，或还没走出第一步）就不列步骤。 */}
      {!message.animationCard && animationSteps.length > 0 ? (
        <View style={{ gap: 2 }}>
          {animationSteps.map((line) => (
            <Label key={line.key} size={12} muted>
              {line.status === 'DONE' ? '✓' : line.status === 'FAILED' ? '×' : '·'} {line.text}
            </Label>
          ))}
        </View>
      ) : null}
      {/* 刚触发、还没走出第一步：先给一句总括，别让消息干等。 */}
      {!message.animationCard && message.animationState === 'GENERATING' && animationSteps.length === 0 ? (
        <Label size={12} muted>{describeAnimationProgress(message.animationProgress)}</Label>
      ) : null}
      {/* 没做成的那句话只在这里出一次——上面只负责步骤行；闸门关闭、道没装配这些没有步骤表的失败也走这里。 */}
      {!message.animationCard && message.animationState === 'UNAVAILABLE' ? (
        <Label size={12} muted>{describeAnimationFailure(message.animationFailReason, message.animationFailDetail)}</Label>
      ) : null}
      {!message.animationCard && message.animationState === 'UNKNOWN' ? (
        <Label size={12} muted>暂时无法确认动画状态，稍后重新进入对话可查看。</Label>
      ) : null}

      {isChild && message.imageUrl ? (
        <TextAction
          title="收录这道题到错题本"
          onPress={() =>
            // 收录仍走 S5 拍题链路（含「孩子确认后才入库」）：页面只把题图交过去
            router.push({
              pathname: "/mistake/capture",
              params: {
                imageUrl: message.imageUrl!,
                ...(message.text ? { questionHint: message.text } : {}),
              },
            })
          }
        />
      ) : null}

      {failed ? (
        <View style={{ gap: 4 }}>
          <Label size={10} muted>
            这次没生成出来。
          </Label>
          <TextAction title={retrying ? "正在重试…" : "再想一次"} disabled={retrying} onPress={onRetry} />
        </View>
      ) : null}

      {!isChild && message.speakable ? (
        <TextAction title={speaking ? "停止朗读" : "朗读讲解"} onPress={onToggleSpeak} />
      ) : null}
    </Bubble>
  );
}
