-- 模型调用记录独立于业务事实；只存文本与媒体摘要，不存媒体本体。
CREATE TABLE "tutor"."LlmCall" (
    "callId" TEXT PRIMARY KEY,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purpose" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "latencyMs" INTEGER NOT NULL,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "errorSummary" TEXT,
    "traceId" TEXT,
    "messageId" TEXT,
    "sessionId" TEXT,
    "requestPayload" JSONB NOT NULL,
    "responsePayload" JSONB,
    "imageRefs" JSONB
);

CREATE INDEX "LlmCall_createdAt_idx" ON "tutor"."LlmCall" ("createdAt");
CREATE INDEX "LlmCall_traceId_idx" ON "tutor"."LlmCall" ("traceId");
CREATE INDEX "LlmCall_messageId_idx" ON "tutor"."LlmCall" ("messageId");
