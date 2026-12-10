/**
 * 听写页（S13 D4 + S14）：从任务详情或聊天卡片进来，词表快照已冻结在任务里。
 * S14 流程（A 方案·专注节奏）：词表勾选 → 设置（纸笔/打字、播报、顺序）→ 倒计时 →
 * 逐词播报（纸笔屏永不显示单词，只有序号+声波）→ 纸笔拍照批改（VLM 转写+服务端判对）
 * 或打字本地判分 → 成绩页（对错逐词回看）。
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useStudy } from "../../store/StudyProvider";
import { Label } from "../../components/ui/Label";
import { Screen } from "../../components/ui/Screen";
import { Panel } from "../../components/ui/Panel";
import { DictationFinishView } from "../../components/dictation/finish-view";
import { GradingView } from "../../components/dictation/grading-view";
import { MAX_PAPER_PAGES, PaperPagesView } from "../../components/dictation/paper-pages-view";
import { PaperStageView } from "../../components/dictation/paper-stage-view";
import { PickWordsView } from "../../components/dictation/pick-words-view";
import { DictationResultView, type ResultVerdict } from "../../components/dictation/result-view";
import { DictationSettingsView } from "../../components/dictation/settings-view";
import { TypingView } from "../../components/dictation/typing-view";
import { base64ToUint8Array, CountdownView } from "../../components/dictation/visuals";
import {
  buildDictationQueue,
  hasChineseDictationWords,
  isDictationCorrect,
  speakDictationEntry,
  stopDictationSpeech,
  type BroadcastMode,
  type DictationOrder,
} from "../../lib/dictation";
import { createDictationTask, fetchDictationRecord, gradeDictationPaper, submitDictationResult } from "../../lib/dictation-api";
import { describeApiError } from "../../lib/api";
import type { DictationGradeResponse, DictationRecordView, DictationTaskPayload, DictationWordSnapshot } from "@learna/contracts";

type Phase = "READY" | "SETTINGS" | "COUNTDOWN" | "PLAYING" | "DONE" | "PAGES" | "GRADING" | "RESULT";
type PlayMode = "paper" | "typing";

/** 成绩页数据源：打字=本地判分；纸笔=服务端批改；跳过=对答案（无成绩）。 */
type ResultSource = "typing" | "paper" | "skipped" | null;

/** 一词的判定记录（打字模式本地即时算，纸笔模式来自服务端批改）。 */
type WordVerdict = ResultVerdict;

export default function DictationScreen() {
  const { taskId, order: orderParam } = useLocalSearchParams<{ taskId: string; order?: string }>();
  const initialOrder: DictationOrder = orderParam === "random" ? "random" : "sequence";
  return <DictationScreenInner key={`${taskId ?? ""}:${initialOrder}`} taskId={taskId} initialOrder={initialOrder} />;
}

function DictationScreenInner({ taskId, initialOrder }: { taskId: string | undefined; initialOrder: DictationOrder }) {
  const router = useRouter();
  const { child, refreshTasks } = useStudy();
  const [record, setRecord] = useState<DictationRecordView | null>(null);
  const [recordLoading, setRecordLoading] = useState(true);
  const [recordError, setRecordError] = useState<string | null>(null);
  const task = record && record.taskId === taskId && record.childId === child.id
    ? { id: record.taskId, child: record.childId, done: record.status === "DONE" || record.status === "OVERDUE_DONE" }
    : null;
  const payload: DictationTaskPayload | undefined = task ? record?.dictation.payload : undefined;
  const lastResult = task ? record?.dictation.lastResult ?? null : null;

  const [phase, setPhase] = useState<Phase>("READY");
  const [selected, setSelected] = useState<boolean[]>([]);
  const [mode, setMode] = useState<PlayMode>("paper");
  const [broadcast, setBroadcast] = useState<BroadcastMode>("both");
  const [order, setOrder] = useState<DictationOrder>(initialOrder);
  /** 队列在「开始」那一刻定格，随机模式下不随渲染漂移 */
  const [queue, setQueue] = useState<DictationWordSnapshot[]>([]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [verdicts, setVerdicts] = useState<WordVerdict[]>([]);
  const [paperResult, setPaperResult] = useState<DictationGradeResponse | null>(null);
  /** 拍到的纸面页（按拍照顺序）：确认后才一起提交，避免第二页的字被当成「没写」。 */
  const [paperPages, setPaperPages] = useState<{ base64: string }[]>([]);
  const [resultSource, setResultSource] = useState<ResultSource>(null);
  const [error, setError] = useState<string | null>(null);

  const words: DictationWordSnapshot[] = useMemo(() => payload?.words ?? [], [payload]);
  const hasChineseWords = useMemo(() => hasChineseDictationWords(words), [words]);
  const current = queue[Math.min(index, Math.max(queue.length - 1, 0))];

  // 词表首次到达时默认全选（S13 存量任务进来同样适用）
  useEffect(() => {
    if (words.length > 0 && selected.length !== words.length) {
      // 词表异步到达时重置选中态，避免上一份同页任务的选择残留。
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelected(words.map(() => true));
    }
  }, [words, selected.length]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      if (!child.id || !taskId) {
        return;
      }
      setRecordLoading(true);
      setRecordError(null);
      void fetchDictationRecord(child.id, taskId).then((value) => {
        if (active) {
          setRecord(value);
        }
      }).catch((cause: unknown) => {
        if (active) {
          setRecord(null);
          setRecordError(describeApiError(cause));
        }
      }).finally(() => {
        if (active) {
          setRecordLoading(false);
        }
      });
      return () => {
        active = false;
      };
    }, [child.id, taskId]),
  );

  // 打字模式：每词进场先念一遍（换词信号是 index/phase）；纸笔的首词念在 COUNTDOWN 结束处
  useLayoutEffect(() => {
    if (phase !== "PLAYING" || mode !== "typing" || !current) {
      return;
    }
    speakDictationEntry(current, broadcast);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  // 纸笔模式：进播报屏念首词（打字由上面的 useLayoutEffect 负责，避免双念）
  const spokenFirst = useRef(false);
  useEffect(() => {
    if (phase === "PLAYING" && mode === "paper" && !spokenFirst.current && queue.length > 0) {
      spokenFirst.current = true;
      speakDictationEntry(queue[0], broadcast);
    }
    if (phase !== "PLAYING") {
      spokenFirst.current = false;
    }
  }, [phase, mode, queue, broadcast]);

  function speakCurrent(): void {
    speakDictationEntry(current, broadcast);
  }

  async function restart(): Promise<void> {
    if (!task || !payload) {
      return;
    }
    try {
      // 旧任务已交卷，同板块新建不会被幂等拦住；直接顶掉当前页
      const created = await createDictationTask(task.child, { ...payload, words: payload.words, standalone: record?.standalone });
      setPhase("READY");
      setVerdicts([]);
      setPaperResult(null);
      setResultSource(null);
      router.replace(order === "random" ? `/dictation/${created.taskId}?order=random` : `/dictation/${created.taskId}`);
    } catch {
      setError("新建听写没有成功，回聊天里再点一次卡片试试");
      router.back();
    }
  }

  function beginDictation(): void {
    const nextQueue = buildDictationQueue(words, selected, order);
    if (nextQueue.length === 0) {
      setError("至少要选一个词");
      return;
    }
    setError(null);
    setQueue(nextQueue);
    setIndex(0);
    setAnswer("");
    setVerdicts([]);
    setPaperResult(null);
    setResultSource(null);
    setPhase("COUNTDOWN");
  }

  function advanceToNext(): void {
    if (index + 1 >= queue.length) {
      stopDictationSpeech();
      if (mode === "paper") {
        setPhase("DONE");
        return;
      }
      // 打字模式最后一词在 goNext 里已汇总交卷，这里不该到
      setPhase("DONE");
      return;
    }
    const nextIndex = index + 1;
    setIndex(nextIndex);
    if (mode === "paper") {
      speakDictationEntry(queue[nextIndex], broadcast);
    }
  }

  function submitTypedAnswer(): void {
    if (!current) {
      return;
    }
    const correct = isDictationCorrect(answer, current.word);
    const record: WordVerdict = {
      entryId: current.entryId,
      word: current.word,
      meaning: current.meaning,
      answer: answer.trim(),
      correct,
    };
    const nextVerdicts = [...verdicts, record];
    setVerdicts(nextVerdicts);
    setAnswer("");
    if (index + 1 >= queue.length) {
      void finishTyped(nextVerdicts);
      return;
    }
    advanceToNext();
  }

  async function finishTyped(allVerdicts: WordVerdict[]): Promise<void> {
    if (!task) {
      return;
    }
    setPhase("GRADING");
    try {
      await submitDictationResult(task.child, task.id, {
        results: allVerdicts.map((item) => ({ entryId: item.entryId, answer: item.answer, correct: item.correct })),
      });
      setResultSource("typing");
      setPhase("RESULT");
      // 今日列表的任务状态要变成已完成
      void refreshTasks();
    } catch {
      // 提交失败回到当前词，本地记录都还在，重试不丢作答
      setVerdicts(allVerdicts.slice(0, -1));
      setAnswer(allVerdicts[allVerdicts.length - 1]?.answer ?? "");
      setPhase("PLAYING");
      setError("提交没有成功，再试一次");
    }
  }

  /** 拍照：首张进「收页」态；重拍时替换最后一页而不是新增。 */
  async function shootPaperPage(replaceLast: boolean): Promise<void> {
    if (!task) {
      return;
    }
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError("需要相机权限才能拍照批改");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 });
    if (result.canceled) {
      return;
    }
    const asset = result.assets[0];
    setError(null);
    try {
      // 限制最长边并转成 JPEG，减少原图超 2.5MB 上限的机会，同时保留手写所需的清晰度
      const context = ImageManipulator.manipulate(asset.uri);
      if (Math.max(asset.width, asset.height) > 2048) {
        context.resize(asset.width >= asset.height ? { width: 2048 } : { height: 2048 });
      }
      const rendered = await context.renderAsync();
      const image = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
      if (!image.base64) {
        throw new Error("照片编码失败");
      }
      const page = { base64: image.base64 as string };
      setPaperPages((previous) => (replaceLast ? [...previous.slice(0, -1), page] : [...previous, page]));
      setPhase("PAGES");
    } catch (err) {
      // 拍照/编码失败停在完成页，重拍即可；纸面还在孩子手里，不丢任何作答
      setPhase(paperPages.length > 0 ? "PAGES" : "DONE");
      setError(describeApiError(err));
    }
  }

  /** 提交所有页：一页或多页都只交一次卷，服务端按页序接着编号。 */
  async function gradeAllPages(): Promise<void> {
    if (!task || paperPages.length === 0) {
      return;
    }
    setPhase("GRADING");
    try {
      const graded = await gradeDictationPaper(
        task.child,
        task.id,
        paperPages.map((page, position) => ({
          name: `dictation-${position + 1}.jpg`,
          type: "image/jpeg",
          bytes: async () => base64ToUint8Array(page.base64),
        })),
        queue.map((entry) => entry.entryId),
      );
      setPaperResult(graded);
      setResultSource("paper");
      setPhase("RESULT");
      void refreshTasks();
    } catch (err) {
      // 批改失败回到收页态：已拍页都还在，补拍或直接重试都不会丢
      setPhase("PAGES");
      setError(describeApiError(err));
    }
  }

  if (!task || !payload) {
    return (
      <Screen title="听写" back>
        <Panel>
          <Label>{recordLoading ? "正在加载听写…" : recordError ?? "找不到这份听写记录。"}</Label>
        </Panel>
      </Screen>
    );
  }

  /** 各状态共用外壳：标题 + 返回，内容区撑满剩余高度（分栏/居中布局都靠它）。 */
  function frame(title: string, body: React.ReactNode) {
    return (
      <Screen title={title} back scroll={false}>
        <View style={{ flex: 1, minHeight: 0 }}>{body}</View>
      </Screen>
    );
  }

  const toResultVerdicts = (
    items: { entryId: string; answer: string; correct: boolean }[],
  ): ResultVerdict[] =>
    items.map((item) => ({
      entryId: item.entryId,
      word: words.find((word) => word.entryId === item.entryId)?.word ?? "",
      meaning: words.find((word) => word.entryId === item.entryId)?.meaning ?? "",
      answer: item.answer,
      correct: item.correct,
    }));

  // 已交卷的任务直接看成绩（重开回看）
  if (phase === "READY" && task.done && lastResult) {
    return frame(
      "听写成绩",
      <DictationResultView
        title="听写成绩"
        source="paper"
        verdicts={toResultVerdicts(lastResult)}
        sourceLabel={lastResult.some((item) => item.source === "vlm") ? "拍照批改" : "打字自测"}
        materialTitle={payload.materialTitle}
        sectionLabel={payload.sectionLabel}
        onRestart={() => void restart()}
        onBack={() => router.back()}
      />,
    );
  }

  if (phase === "READY") {
    return frame(
      "听写",
      <PickWordsView
        materialTitle={payload.materialTitle}
        sectionLabel={payload.sectionLabel}
        words={words}
        selected={selected}
        shuffle={order === "random"}
        error={error}
        onToggle={(position) =>
          setSelected((prev) => prev.map((value, indexOfWord) => (indexOfWord === position ? !value : value)))
        }
        onToggleAll={() => {
          const allChosen = selected.length > 0 && selected.every(Boolean);
          setSelected((prev) => prev.map(() => !allChosen));
        }}
        onToggleShuffle={() => setOrder((prev) => (prev === "random" ? "sequence" : "random"))}
        onNext={() => setPhase("SETTINGS")}
      />,
    );
  }

  if (phase === "SETTINGS") {
    return frame(
      "怎么听写",
      <DictationSettingsView
        mode={mode}
        broadcast={broadcast}
        order={order}
        chinese={hasChineseWords}
        error={error}
        onChangeMode={setMode}
        onChangeBroadcast={setBroadcast}
        onChangeOrder={setOrder}
        onStart={beginDictation}
        onBack={() => setPhase("READY")}
      />,
    );
  }

  if (phase === "COUNTDOWN") {
    return <CountdownView onEnd={() => setPhase("PLAYING")} />;
  }

  if (phase === "PLAYING" && mode === "paper") {
    // 纸笔播报屏：永不显示单词（防抄），只有序号+声波+两个大按钮
    return (
      <PaperStageView
        index={index}
        total={queue.length}
        broadcast={broadcast}
        chinese={hasChineseWords}
        onReplay={speakCurrent}
        onNext={advanceToNext}
      />
    );
  }

  if ((phase === "PLAYING" || phase === "GRADING") && mode === "typing") {
    // 打字模式：播报按设置生效，交互保持「听词→拼写→下一个」
    return frame(
      "听写中",
      <TypingView
        index={index}
        total={queue.length}
        meaning={current?.meaning ?? ""}
        chinese={hasChineseWords}
        answer={answer}
        error={error}
        locked={phase === "GRADING"}
        onChangeAnswer={setAnswer}
        onReplay={speakCurrent}
        onSubmit={submitTypedAnswer}
      />,
    );
  }

  if (phase === "DONE") {
    return frame(
      "听写完成",
      <DictationFinishView
        wordCount={queue.length}
        error={error}
        onGrade={() => void shootPaperPage(false)}
        onSkipGrading={() => {
          setResultSource("skipped");
          setPhase("RESULT");
        }}
      />,
    );
  }

  if (phase === "PAGES") {
    return frame(
      "拍照批改",
      <PaperPagesView
        pages={paperPages}
        busy={false}
        maxPages={MAX_PAPER_PAGES}
        onAddPage={() => void shootPaperPage(false)}
        onRetakeLast={() => void shootPaperPage(true)}
        onGrade={() => void gradeAllPages()}
        onBack={() => setPhase("DONE")}
      />,
    );
  }

  if (phase === "GRADING") {
    // 纸笔批改等待屏：照片在路上，认字、逐词比对
    return frame("拍照批改", <GradingView onRetake={() => setPhase("DONE")} />);
  }

  // RESULT：纸笔批改 / 打字自测 / 没批改对答案三态共用成绩页
  if (resultSource === "paper" && paperResult) {
    return frame(
      "批改结果",
      <DictationResultView
        title="批改结果"
        source="paper"
        verdicts={paperResult.results.map((item) => ({
          entryId: item.entryId,
          word: item.word,
          meaning: item.meaning,
          answer: item.written,
          correct: item.correct,
        }))}
        sourceLabel="拍照批改"
        materialTitle={payload.materialTitle}
        sectionLabel={payload.sectionLabel}
        onRestart={() => void restart()}
        onBack={() => router.back()}
      />,
    );
  }
  if (resultSource === "typing") {
    return frame(
      "听写成绩",
      <DictationResultView
        title="听写成绩"
        source="typing"
        verdicts={verdicts}
        sourceLabel="打字自测"
        materialTitle={payload.materialTitle}
        sectionLabel={payload.sectionLabel}
        onRestart={() => void restart()}
        onBack={() => router.back()}
      />,
    );
  }
  // skipped：对答案模式（这次没批改，孩子自己对）
  return frame(
    "对答案",
    <DictationResultView
      title="对答案"
      source="skipped"
      verdicts={queue.map((entry) => ({
        entryId: entry.entryId,
        word: entry.word,
        meaning: entry.meaning,
        answer: "",
        correct: true,
      }))}
      sourceLabel="没批改，自己对一对"
      materialTitle={payload.materialTitle}
      sectionLabel={payload.sectionLabel}
      onRestart={() => void restart()}
      onBack={() => router.back()}
    />,
  );
}
