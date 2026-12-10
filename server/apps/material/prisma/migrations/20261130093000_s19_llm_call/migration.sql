-- S19 P0：资料服务的模型调用观测表（与 tutor 同结构，schema 换 material）
CREATE TABLE "material"."LlmCall" (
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

CREATE INDEX "LlmCall_createdAt_idx" ON "material"."LlmCall" ("createdAt");
CREATE INDEX "LlmCall_traceId_idx" ON "material"."LlmCall" ("traceId");
CREATE INDEX "LlmCall_messageId_idx" ON "material"."LlmCall" ("messageId");
