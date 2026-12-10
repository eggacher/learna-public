/**
 * 专注会话接线：本地正计时显示 + 服务端会话同步。
 * 切后台/锁屏只做「本地立即暂停 + 尽力上报」，请求发不出去就排队，回前台先冲队列，
 * 因此弱网或后台被杀时的暂停时刻仍以 occurredAt 为准，服务端按日志结算。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type { FocusPauseReason, FocusSessionView } from "@learna/contracts";
import { currentDeviceId, loadFocusSeq, nextFocusSeq } from "./device";
import { ApiError } from "./api";
import {
  finishFocusSession,
  heartbeatTaskOccupancy,
  pauseFocusSession,
  resumeFocusSession,
  startFocusSession,
} from "./focus-api";
import { PauseQueue } from "./pause-queue";
import { clearPendingFocusFinish, readPendingFocusFinish, savePendingFocusFinish } from "./pending-focus-finish";
import { useOccupancyHeartbeat } from "./use-occupancy-heartbeat";

export type FocusPhase = "idle" | "starting" | "running" | "paused" | "pausedForHelp";

const TICK_INTERVAL_MS = 500;

export interface FocusSessionHandle {
  phase: FocusPhase;
  elapsedSec: number;
  leaseId: string | null;
  notice: string | null;
  start: (plannedMinutes?: number) => Promise<void>;
  finishRound: () => Promise<void>;
  plannedMinutes: number | null;
  finishPending: boolean;
  pauseManually: () => Promise<void>;
  resume: () => Promise<void>;
  pauseForHelp: () => Promise<void>;
  finish: () => Promise<void>;
  finishSilently: () => void;
  clearNotice: () => void;
}

export function useFocusSession(task: { id: string; child: string } | undefined): FocusSessionHandle {
  const [phase, setPhase] = useState<FocusPhase>("idle");
  const [leaseId, setLeaseId] = useState<string | null>(null);
  const [finishPending, setFinishPending] = useState(false);
  const [plannedMinutes, setPlannedMinutes] = useState<number | null>(null);
  const pendingFinishRef = useRef<{ seq: number; occurredAt: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const sessionRef = useRef<FocusSessionView | null>(null);
  const taskRef = useRef(task);
  taskRef.current = task;
  const phaseRef = useRef<FocusPhase>("idle");
  const baseSecRef = useRef(0);
  const runningSinceRef = useRef<number | null>(null);
  const now = useCallback(() => new Date().toISOString(), []);

  const setPhaseBoth = useCallback((next: FocusPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const elapsedSec = useCallback(() => {
    const startedAt = runningSinceRef.current;
    const live = startedAt === null ? 0 : Math.floor((Date.now() - startedAt) / 1000);
    return Math.max(0, baseSecRef.current + live);
  }, []);

  /** 队列发出时才知道会话 ID，所以凭据从 ref 读，不在构造时固化。 */
  const queueRef = useRef<PauseQueue | null>(null);
  queueRef.current ??= new PauseQueue(async (pending) => {
    const session = sessionRef.current;
    const currentTask = taskRef.current;
    if (!session || !currentTask) {
      throw new Error("专注会话不可用");
    }
    await pauseFocusSession(currentTask.child, currentTask.id, session.sessionId, pending);
  });
  const queue = queueRef.current;

  const applyView = useCallback(
    (view: FocusSessionView) => {
      sessionRef.current = view;
      setPlannedMinutes(view.plannedMinutes);
      baseSecRef.current = view.focusDurationSec;
      if (view.state === "RUNNING") {
        runningSinceRef.current = Date.now();
        setPhaseBoth("running");
        return;
      }
      runningSinceRef.current = null;
      if (view.state === "PAUSED_FOR_HELP") {
        setPhaseBoth("pausedForHelp");
        return;
      }
      setPhaseBoth(view.state === "PAUSED" ? "paused" : "idle");
    },
    [setPhaseBoth],
  );

  const enqueuePause = useCallback(
    (reason: FocusPauseReason) => {
      baseSecRef.current = elapsedSec();
      runningSinceRef.current = null;
      setPhaseBoth(reason === "HELP" ? "pausedForHelp" : "paused");
      queue.push({ reason, seq: nextFocusSeq(), occurredAt: now() });
      setTick((value) => value + 1);
    },
    [elapsedSec, now, queue, setPhaseBoth],
  );

  const start = useCallback(async (minutes?: number) => {
    if (!task || phaseRef.current !== "idle") {
      return;
    }
    setPhaseBoth("starting");
    await loadFocusSeq();
    try {
      const pending = await readPendingFocusFinish(task.child, task.id);
      if (pending) {
        for (const pause of pending.pauses ?? []) {
          try {
            await pauseFocusSession(task.child, task.id, pending.sessionId, pause);
          } catch (error) {
            if (!(error instanceof ApiError) || error.problem.type !== "TASK_SESSION_STATE_INVALID") {
              throw error;
            }
          }
        }
        await finishFocusSession(task.child, task.id, pending.sessionId, pending);
        await clearPendingFocusFinish(task.child, task.id);
      }
      const view = await startFocusSession(task.child, task.id, await currentDeviceId(), minutes);
      setLeaseId(view.leaseId);
      setNotice(null);
      applyView(view);
    } catch (error) {
      setPhaseBoth("idle");
      throw error;
    }
  }, [applyView, setPhaseBoth, task]);

  const pauseManually = useCallback(async () => {
    if (phaseRef.current !== "running") {
      return;
    }
    enqueuePause("BACKGROUND");
    await queue.flush();
  }, [enqueuePause, queue]);

  const pauseForHelp = useCallback(async () => {
    if (phaseRef.current === "running") {
      enqueuePause("HELP");
    }
    await queue.flush();
  }, [enqueuePause, queue]);

  const resume = useCallback(async () => {
    const session = sessionRef.current;
    if (!task || !session) {
      return;
    }
    if (pendingFinishRef.current) {
      throw new Error("本轮正在结束，请先重试结束");
    }
    await queue.flush();
    if (queue.size > 0) {
      throw new Error("暂停记录尚未同步，请重试");
    }
    applyView(
      await resumeFocusSession(task.child, task.id, session.sessionId, { seq: nextFocusSeq(), occurredAt: now() }),
    );
  }, [applyView, now, queue, task]);

  const clearLocal = useCallback(() => {
    sessionRef.current = null;
    pendingFinishRef.current = null;
    setFinishPending(false);
    setPlannedMinutes(null);
    runningSinceRef.current = null;
    baseSecRef.current = 0;
    queue.clear();
    setLeaseId(null);
    setPhaseBoth("idle");
  }, [queue, setPhaseBoth]);

  // 固定结束时刻与序号，网络重试不能把等待时间算进本轮。
  const finishRound = useCallback(async () => {
    const session = sessionRef.current;
    if (!task || !session) {
      return;
    }
    if (!pendingFinishRef.current) {
      baseSecRef.current = elapsedSec();
      runningSinceRef.current = null;
      setPhaseBoth("paused");
      pendingFinishRef.current = { seq: nextFocusSeq(), occurredAt: now() };
      setFinishPending(true);
    }
    await savePendingFocusFinish(task.child, task.id, { sessionId: session.sessionId, ...pendingFinishRef.current, pauses: queue.snapshot() });
    await queue.flush();
    if (queue.size > 0) {
      throw new Error("暂停记录尚未同步，请重试");
    }
    await finishFocusSession(task.child, task.id, session.sessionId, pendingFinishRef.current);
    await clearPendingFocusFinish(task.child, task.id);
    clearLocal();
  }, [clearLocal, elapsedSec, now, queue, setPhaseBoth, task]);

  // 离页也保留结束时刻；失败后下次进入先补报，不能把离页时间算入本轮。
  const finish = useCallback(async () => {
    if (!sessionRef.current) {
      return;
    }
    try {
      await finishRound();
    } catch {
      // 本地保存成功的结束请求留待下次进入时重试。
    }
  }, [finishRound]);

  // 计时器只负责让界面刷新，真实时长以服务端结算为准。
  useEffect(() => {
    if (phase !== "running") {
      return;
    }
    const timer = setInterval(() => setTick((value) => value + 1), TICK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [phase]);

  const active = phase === "running" || phase === "paused" || phase === "pausedForHelp";
  const activeRef = useRef(active);
  activeRef.current = active;
  const beat = useCallback(async () => {
    if (!task) {
      return;
    }
    await heartbeatTaskOccupancy(task.child, task.id, await currentDeviceId());
  }, [task]);
  const onLost = useCallback(() => {
    setNotice("这个任务的专注已失效，可能已在其他设备上结束。");
    clearLocal();
  }, [clearLocal]);
  useOccupancyHeartbeat(useMemo(() => ({ active, beat, onLost }), [active, beat, onLost]));

  // 切后台或锁屏：本地立即暂停，并尽力把暂停上报出去。
  // 回到前台立即补一次续租（BUG-002）：后台时心跳定时器被系统冻结，租约可能已过期，
  // 不能等下一个 30 秒心跳——那之前孩子点「完成」会带着过期凭据被拒。
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active" && phaseRef.current === "running") {
        enqueuePause("BACKGROUND");
        void queue.flush();
        return;
      }
      if (next === "active" && activeRef.current && sessionRef.current) {
        void beat().catch(() => undefined);
      }
    });
    return () => subscription.remove();
  }, [activeRef, beat, enqueuePause, queue]);

  return {
    phase,
    plannedMinutes,
    finishPending,
    finishRound,
    elapsedSec: elapsedSec(),
    leaseId,
    notice,
    start,
    pauseManually,
    resume,
    pauseForHelp,
    finish,
    finishSilently: clearLocal,
    clearNotice: () => setNotice(null),
  };
}
