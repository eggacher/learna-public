/** 任务专注秒针音效：读取本地偏好并随会话阶段播放。 */
import { useCallback, useEffect, useState } from "react";
import { loadTickMuted, saveTickMuted } from "./device";
import type { FocusPhase } from "./use-focus-session";
import { useTickSound } from "./use-tick-sound";

export function useTaskTickSound(phase: FocusPhase, elapsedSeconds: number) {
  const [tickMuted, setTickMuted] = useState(false);
  // 偏好异步加载，加载前按未静音的默认值处理。
  useEffect(() => {
    void loadTickMuted().then(setTickMuted);
  }, []);
  const toggleTickMuted = useCallback(() => {
    setTickMuted((current) => {
      const next = !current;
      void saveTickMuted(next);
      return next;
    });
  }, []);
  useTickSound(phase, elapsedSeconds, tickMuted);
  return { tickMuted, toggleTickMuted };
}
