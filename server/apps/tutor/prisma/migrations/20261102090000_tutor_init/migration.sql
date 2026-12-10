-- S8 A 步：小书童辅导会话、消息与媒体（手写 SQL，与 prisma/schema.prisma 对齐）。
-- 消息 text 存原始 Markdown 源文；情绪分档只落服务端，不回传孩子端（PRD 4.6）。

CREATE TABLE "tutor"."TutorSession" (
  "sessionId" TEXT NOT NULL,
  "childId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "relatedTaskId" TEXT,
  "taskTitle" TEXT,
  "subject" TEXT,
  "requestKey" TEXT,
  "requestHash" TEXT,
  "title" TEXT NOT NULL,
  "rollingSummary" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastMessageAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TutorSession_pkey" PRIMARY KEY ("sessionId")
);

-- 建会话幂等：同孩子同 key 只允许一条（D5）
CREATE UNIQUE INDEX "TutorSession_childId_requestKey_key"
  ON "tutor"."TutorSession"("childId", "requestKey");

-- 一任务一条未关闭的专注求助会话（拍板 #1）：靠部分唯一索引兜住并发建会话
CREATE UNIQUE INDEX "TutorSession_focus_open_task_key"
  ON "tutor"."TutorSession"("childId", "relatedTaskId")
  WHERE "type" = 'FOCUS_HELP' AND "status" = 'OPEN';

-- 会话列表按最后消息时间游标翻页
CREATE INDEX "TutorSession_childId_lastMessageAt_idx"
  ON "tutor"."TutorSession"("childId", "lastMessageAt");

CREATE INDEX "TutorSession_childId_type_status_idx"
  ON "tutor"."TutorSession"("childId", "type", "status");

CREATE TABLE "tutor"."ChatMessage" (
  "messageId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "childId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "text" TEXT NOT NULL DEFAULT '',
  "imageRef" TEXT,
  "audioRef" TEXT,
  "stillStuck" BOOLEAN NOT NULL DEFAULT false,
  "emotionLevel" TEXT NOT NULL DEFAULT 'NONE',
  "intent" TEXT,
  "clarificationOptions" JSONB,
  "fullSolution" TEXT,
  "speakable" BOOLEAN,
  "modelVersion" TEXT,
  "replyState" TEXT NOT NULL DEFAULT 'COMPLETED',
  "replyErrorCode" TEXT,
  "claimedAt" TIMESTAMP(3) WITH TIME ZONE,
  "claimOwner" TEXT,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "requestKey" TEXT,
  "requestHash" TEXT,
  "traceId" TEXT,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("messageId")
);

ALTER TABLE "tutor"."ChatMessage"
  ADD CONSTRAINT "ChatMessage_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "tutor"."TutorSession"("sessionId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "ChatMessage_sessionId_requestKey_key"
  ON "tutor"."ChatMessage"("sessionId", "requestKey");

CREATE INDEX "ChatMessage_sessionId_createdAt_idx"
  ON "tutor"."ChatMessage"("sessionId", "createdAt");

-- 轮询与 worker 领取都按「会话 + 回应状态」筛
CREATE INDEX "ChatMessage_sessionId_replyState_idx"
  ON "tutor"."ChatMessage"("sessionId", "replyState");

CREATE TABLE "tutor"."TutorMedia" (
  "mediaId" TEXT NOT NULL,
  "childId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "storageKey" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "durationMs" INTEGER,
  "width" INTEGER,
  "height" INTEGER,
  "sessionId" TEXT,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TutorMedia_pkey" PRIMARY KEY ("mediaId")
);

CREATE INDEX "TutorMedia_childId_createdAt_idx"
  ON "tutor"."TutorMedia"("childId", "createdAt");
