-- C 步语音：录音转写文本落库（手写 SQL，与 prisma/schema.prisma 对齐）。
-- 为什么把转写结果存在 tutor_media 上：同一条录音重试不该再向供应商计费一次，
-- 顺带让「识别过但没发送」的草稿在换设备后仍能取回。

ALTER TABLE "tutor"."TutorMedia"
  ADD COLUMN "transcript" TEXT,
  ADD COLUMN "transcriptProvider" TEXT,
  ADD COLUMN "transcribedAt" TIMESTAMP(3) WITH TIME ZONE;
