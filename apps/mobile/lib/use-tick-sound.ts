/**
 * 专注倒计时的秒针音效：running 期间每到整秒播一声轻「嗒」。
 *
 * 为什么跟着 elapsedSec 走而不是自己开定时器：计时器刷新节奏已有
 * （use-focus-session 每 500ms 一跳），秒针只在整秒边界响一声，
 * 与界面倒计时天然同源，暂停/恢复/重连都不会漂移出第二声。
 *
 * 音量与静音跟随系统媒体设置（expo-audio 默认行为）：iOS 静音键
 * 拨静音不响，Android 调低媒体音量即轻；app 内静音开关由页面传入。
 */
import { useEffect, useRef } from "react";
import { createAudioPlayer } from "expo-audio";
import type { AudioPlayer } from "expo-audio";

export function useTickSound(
  phase: "idle" | "starting" | "running" | "paused" | "pausedForHelp",
  elapsedSec: number,
  muted: boolean,
): void {
  const playerRef = useRef<AudioPlayer | null>(null);
  const lastTickSecRef = useRef(-1);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  // 预加载一次；组件卸载时释放，避免泄漏底层播放器
  useEffect(() => {
    const player = createAudioPlayer(require("../assets/sounds/tick.wav"));
    playerRef.current = player;
    return () => {
      player.release();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (phase !== "running") {
      // 暂停/结束后重置：恢复时第一秒会响一声，当作「继续」的提示
      lastTickSecRef.current = -1;
      return;
    }
    if (elapsedSec === lastTickSecRef.current) {
      return;
    }
    // 静音时同样推进游标：切回响铃的第一秒不补响，保持安静预期
    lastTickSecRef.current = elapsedSec;
    if (mutedRef.current) {
      return;
    }
    const player = playerRef.current;
    if (!player) {
      return;
    }
    player.seekTo(0);
    player.play();
  }, [phase, elapsedSec]);
}
