/**
 * 听写规则判分与语音播报（S13 D4 + S14 + S26）：
 * 纯规则与队列规划在 ./dictation-rules.ts，本文件接入 expo-speech。
 */
import * as Speech from "expo-speech";
import { planDictationSpeech, type BroadcastMode, type SpeakableEntry } from "./dictation-rules";

export * from "./dictation-rules";

/** 按播报模式念一个词：连 speak 会排队，先 stop 防叠音。 */
export function speakDictationEntry(entry: SpeakableEntry | undefined, mode: BroadcastMode): void {
  const steps = planDictationSpeech(entry, mode);
  if (steps.length === 0) {
    return;
  }
  Speech.stop();
  for (const step of steps) {
    Speech.speak(step.text, step.options);
  }
}

/** 结束听写时停掉尚未念完的语音，避免声音拖到完成页。 */
export function stopDictationSpeech(): void {
  Speech.stop();
}
