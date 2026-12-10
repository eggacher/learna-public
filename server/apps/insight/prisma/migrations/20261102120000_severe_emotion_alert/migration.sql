-- S8 → S7：重度情绪/安全信号（手写 SQL，与 prisma/schema.prisma 对齐）。
-- 只记「发生过」与时刻，不存消息原文（PRD 4.6：周报不引用孩子原话）；主键 messageId 保证重复投递幂等。

CREATE TABLE "insight"."SevereEmotionAlert" (
  "messageId" TEXT NOT NULL,
  "childId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "detectedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SevereEmotionAlert_pkey" PRIMARY KEY ("messageId")
);

-- 周报按「孩子 + 时间窗」判断本周是否出现过
CREATE INDEX "SevereEmotionAlert_childId_detectedAt_idx"
  ON "insight"."SevereEmotionAlert"("childId", "detectedAt");
