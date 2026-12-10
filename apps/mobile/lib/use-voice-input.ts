/**
 * 按住说话 → 录音上传 → 服务端转写 → 松手直接发送（S8 语音交互，ADR-0001 v2）。
 *
 * 单路径纪律：按住说话只走「expo-audio 录音（16 kHz 单声道 m4a）→ 上传 tutor →
 * 服务端 ASR 转写（ASR_PROVIDER=baidu）」。端侧识别（Android SpeechRecognizer /
 * iOS Speech）曾做过「端侧优先、录音兜底」的双路径，但真机上 Google 引擎鉴权失效
 * （BadAuthentication → error=network）且降级链路对「松手后才报错」的场景救不回来，
 * 排障成本高于收益，已搁置——恢复端侧的方案讨论见 ADR-0001。
 *
 * 两条纪律：
 * ① 松手即发送是产品口径（ADR-0001，推翻 PRD 4.5 旧纪律）：没识别到文字就不发送，
 *    上移取消直接丢录音——误识别的第一道防线是「没听清不发」；
 * ② 失败如实分说（没权限 / 没录上 / 识别失败 / 没听清），不一律「网络错误」。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from 'expo-audio'
import { describeApiError } from './api'
import { transcribeTutorAudio, uploadTutorAudio } from './tutor-api'

/** 按住说话上限：超过 60 秒自动收尾，避免一条录音把上传和识别拖垮。 */
const MAX_SECONDS = 60

const RECORDING_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 64_000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.HIGH,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: { mimeType: 'audio/webm', bitsPerSecond: 64_000 },
}

export type VoicePhase = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'error'

export interface VoiceInputState {
  phase: VoicePhase
  /** 按住说话的秒数：按钮上显示，让孩子知道还在录 */
  seconds: number
  error: string
  /** 网页端没有语音输入：webm 容器服务端不认，如实说清楚 */
  supported: boolean
  /** 返回是否真正开始录音：失败（无权限/设备异常）时调用方好收场（比如退回打字模式） */
  start: () => Promise<boolean>
  /** 点麦克风时预请求权限：授权弹窗不该出现在按住期间，否则授权回来手指早松了 */
  ensurePermission: () => Promise<boolean>
  /** 结束录音并识别：返回文本（空/失败返回 null，调用方据此不发送） */
  finish: () => Promise<string | null>
  cancel: () => Promise<void>
  clearError: () => void
}

export function useVoiceInput(childId: string): VoiceInputState {
  const recorder = useAudioRecorder(RECORDING_OPTIONS)
  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState('')
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  /** 防止松开与自动收尾同时执行两次 stop */
  const finishingRef = useRef(false)
  /** 让计时器里的自动收尾拿到最新的 finish（避免闭包拿到旧的 phase） */
  const finishRef = useRef<(() => Promise<string | null>) | null>(null)
  const supported = Platform.OS !== 'web'

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  useEffect(() => clearTimer, [clearTimer])

  const beginTiming = useCallback(() => {
    setSeconds(0)
    setPhase('recording')
    timerRef.current = setInterval(() => {
      setSeconds((value) => {
        const next = value + 1
        if (next >= MAX_SECONDS) void finishRef.current?.()
        return next
      })
    }, 1000)
  }, [])

  const stopRecording = useCallback(async () => {
    try {
      await recorder.stop()
    } catch {
      // 已经停了就不要再报一次错：这里的目标只是收尾
    }
  }, [recorder])

  const start = useCallback(async (): Promise<boolean> => {
    if (!supported || phase === 'recording' || phase === 'transcribing') return false
    setError('')
    setPhase('requesting')
    try {
      // 权限一般已在 ensurePermission（点麦克风时）预请求过，这里兜底再要一次
      const permission = await requestRecordingPermissionsAsync()
      if (!permission.granted) {
        setPhase('error')
        setError('没有麦克风权限。到系统设置里允许「时习之」使用麦克风，或者直接打字。')
        return false
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      await recorder.prepareToRecordAsync()
      recorder.record()
      beginTiming()
      return true
    } catch (caught) {
      clearTimer()
      setPhase('error')
      setError(describeVoiceFailure(caught))
      return false
    }
  }, [beginTiming, clearTimer, phase, recorder, supported])

  const finish = useCallback(async (): Promise<string | null> => {
    if (phase !== 'recording' || finishingRef.current) return null
    finishingRef.current = true
    clearTimer()
    setPhase('transcribing')
    try {
      await stopRecording()
      const uri = recorder.uri
      if (!uri) {
        setPhase('error')
        setError('这段录音没录上，再试一次或直接打字。')
        return null
      }
      const uploaded = await uploadTutorAudio(childId, uri)
      const transcribed = await transcribeTutorAudio(childId, uploaded.audioId)
      const spoken = transcribed.text.trim()
      setPhase('idle')
      if (!spoken) {
        // 没听清就不发送：留在按住说话状态，让孩子重说一遍
        setError('没听清，再试一次或直接打字。')
        return null
      }
      return spoken
    } catch (caught) {
      setPhase('error')
      setError(describeApiError(caught))
      return null
    } finally {
      finishingRef.current = false
    }
  }, [childId, clearTimer, phase, recorder.uri, stopRecording])

  const cancel = useCallback(async () => {
    clearTimer()
    if (phase === 'recording') await stopRecording()
    setPhase('idle')
    setSeconds(0)
  }, [clearTimer, phase, stopRecording])

  /** 点麦克风图标时预请求：权限弹窗绝不能在按住说话期间弹（授权回来手指早松了） */
  const ensurePermission = useCallback(async (): Promise<boolean> => {
    if (!supported) return false
    try {
      const permission = await requestRecordingPermissionsAsync()
      if (!permission.granted) {
        setPhase('error')
        setError('没有麦克风权限。到系统设置里允许「时习之」使用麦克风，或者直接打字。')
        return false
      }
      return true
    } catch (caught) {
      setPhase('error')
      setError(describeVoiceFailure(caught))
      return false
    }
  }, [supported])

  useEffect(() => {
    finishRef.current = finish
  }, [finish])

  return {
    phase,
    seconds,
    error,
    supported,
    start,
    ensurePermission,
    finish,
    cancel,
    clearError: () => setError(''),
  }
}

/** 录音权限/设备类失败：与识别失败分开说，孩子才知道该去设置还是该重录。 */
function describeVoiceFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/permission|denied|NotAllowed/i.test(message)) {
    return '没有麦克风权限。到系统设置里允许「时习之」使用麦克风，或者直接打字。'
  }
  return '没能开始录音，再试一次或直接打字。'
}
