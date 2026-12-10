/**
 * 语音转写（C 步）：上传的录音 → 供应商识别 → **可编辑草稿文本**。
 *
 * 三条纪律：
 * 1. 只给文本，不代孩子发送——是否发、发之前改不改，由孩子在输入框里决定（PRD 4.5）；
 * 2. 转写结果落库：同一条录音重试不再向供应商计费，换设备也能取回刚才识别出的草稿；
 * 3. 失败分三类如实说（不可用 / 被拒绝 / 没听清），不把「听不清」说成「网络错误」。
 */
import { Inject, Injectable } from '@nestjs/common'
import { ProblemError } from '@server/http'
import { observeCall, runWithObservation } from '@server/llm'
import { LlmObservationService } from '../llm-observation.service'
import type { TutorTranscriptionResponse } from '@learna/contracts'
import { PrismaService } from '../../prisma/prisma.module'
import { MediaService } from '../media.service'
import { ASR_PROVIDER, AsrProviderError, type AsrProvider } from './asr.port'

@Injectable()
export class TranscriptionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly observation: LlmObservationService,
    @Inject(ASR_PROVIDER) private readonly asr: AsrProvider,
  ) {}

  async transcribe(childId: string, audioId: string, traceId?: string): Promise<TutorTranscriptionResponse> {
    const audio = await this.media.getAudio(childId, audioId)
    // 已经识别过就原样返回：孩子点两次「转成文字」不该产生两笔调用
    if (audio.transcript) return { text: audio.transcript }

    const stored = await this.media.readAudio(childId, audioId)
    const text = await runWithObservation({ sink: this.observation, traceId }, () => observeCall({
      purpose: 'asr', provider: this.asr.name, model: this.asr.name,
      requestPayload: { audioId, mimeType: audio.contentType, bytes: stored.content.length },
    }, async () => {
      const value = await this.recognize(childId, stored.content, audio.contentType)
      return { value, responsePayload: { text: value } }
    }))

    const trimmed = text.trim()
    if (!trimmed) {
      throw new ProblemError(422, 'TUTOR_TRANSCRIPTION_EMPTY', '这段录音没听清，再说一次或直接打字')
    }

    await this.prisma.tutorMedia.update({
      where: { mediaId: audioId },
      data: {
        transcript: trimmed,
        transcriptProvider: this.asr.name,
        transcribedAt: new Date(),
      },
    })
    return { text: trimmed }
  }

  private async recognize(childId: string, content: Buffer, contentType: string): Promise<string> {
    try {
      return await this.asr.transcribe({ content, contentType, childId })
    } catch (error) {
      if (error instanceof AsrProviderError) {
        throw error.code === 'UNAVAILABLE'
          ? new ProblemError(503, 'TUTOR_TRANSCRIPTION_UNAVAILABLE', '语音识别暂时用不了，先打字吧')
          : new ProblemError(502, 'TUTOR_TRANSCRIPTION_FAILED', '这次没识别成功，可以重试或直接打字')
      }
      throw new ProblemError(502, 'TUTOR_TRANSCRIPTION_FAILED', '这次没识别成功，可以重试或直接打字')
    }
  }
}
