/**
 * 学情控制器：拉近 7 天达成率、错题摘要与所选日期的任务回执，不决定页面布局。
 * 日期一律按上海日历算，避免设备时区改变回执归属。
 */
import { useCallback, useEffect, useState } from "react";
import type {
  DailyTaskReportResponse,
  ErrorInferenceClueResponse,
  FocusAchievementResponse,
  WeakPointSummaryResponse,
} from "@learna/contracts";
import { fetchInferredErrorClues, fetchWeakPointSummary } from "./insight-api";
import { fetchDailyTaskReport, fetchFocusAchievement } from "./tasks-api";

const DAY_MS = 86400000;

/** 上海日历日（YYYY-MM-DD）：offset 0 是今天，1 是昨天。 */
export function shanghaiDateAtOffset(offset: number): string {
  return new Date(Date.now() + 8 * 3600000 - offset * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export interface InsightOverview {
  phase: "loading" | "ready" | "failed";
  reportPhase: "loading" | "ready" | "failed";
  focus: FocusAchievementResponse | null;
  summary: WeakPointSummaryResponse | null;
  /** AI 推断线索：取不到时为 null，页面隐藏这一块，不影响其他区块 */
  inferredClues: ErrorInferenceClueResponse | null;
  report: DailyTaskReportResponse | null;
  /** 从早到晚的 7 个日期，最后一个就是今天。 */
  dates: string[];
  selectedDate: string;
  selectDate: (date: string) => void;
  retry: () => void;
}

export function useInsightOverview(childId: string): InsightOverview {
  const dates = Array.from({ length: 7 }, (_, index) =>
    shanghaiDateAtOffset(6 - index),
  );
  const [selectedOffset, setSelectedOffset] = useState(0);
  const [retryToken, setRetryToken] = useState(0);
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [focus, setFocus] = useState<FocusAchievementResponse | null>(null);
  const [summary, setSummary] = useState<WeakPointSummaryResponse | null>(null);
  const [inferredClues, setInferredClues] = useState<ErrorInferenceClueResponse | null>(null);
  const [report, setReport] = useState<DailyTaskReportResponse | null>(null);
  const [reportPhase, setReportPhase] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const selectedDate = shanghaiDateAtOffset(selectedOffset);

  useEffect(() => {
    let active = true;
    if (!childId) {
      setPhase("ready");
      return () => {
        active = false;
      };
    }
    setPhase("loading");
    Promise.all([fetchFocusAchievement(childId), fetchWeakPointSummary(childId)])
      .then(([nextFocus, nextSummary]) => {
        if (!active) {
          return;
        }
        setFocus(nextFocus);
        setSummary(nextSummary);
        setPhase("ready");
      })
      .catch(() => {
        if (active) {
          setPhase("failed");
        }
      });
    // 推断线索是附加信息：单独取，失败只隐藏这一块（推断可能还没跑或上游暂不可用）
    fetchInferredErrorClues(childId)
      .then((nextClues) => {
        if (active) {
          setInferredClues(nextClues);
        }
      })
      .catch(() => {
        if (active) {
          setInferredClues(null);
        }
      });
    return () => {
      active = false;
    };
  }, [childId, retryToken]);

  useEffect(() => {
    let active = true;
    if (!childId) {
      setReportPhase("ready");
      return () => {
        active = false;
      };
    }
    setReportPhase("loading");
    fetchDailyTaskReport(childId, selectedDate)
      .then((nextReport) => {
        if (!active) {
          return;
        }
        setReport(nextReport);
        setReportPhase("ready");
      })
      .catch(() => {
        if (active) {
          setReportPhase("failed");
        }
      });
    return () => {
      active = false;
    };
  }, [childId, selectedDate, retryToken]);

  const selectDate = useCallback(
    (date: string) => {
      const index = dates.indexOf(date);
      if (index >= 0) {
        setSelectedOffset(6 - index);
      }
    },
    // dates 由固定长度与日期生成，长度恒为 7；只随 selectedOffset 变化重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedOffset],
  );

  const retry = useCallback(() => setRetryToken((value) => value + 1), []);

  return {
    phase,
    reportPhase,
    focus,
    summary,
    inferredClues,
    report,
    dates,
    selectedDate,
    selectDate,
    retry,
  };
}
