-- S6 A 步：复习调度首版表结构（手写 SQL，与 prisma/schema.prisma 对齐）。
-- 一个孩子一道原错题一条调度；作答与状态迁移各自留历史。

CREATE TABLE "review"."ReviewSchedule" (
  "id" TEXT PRIMARY KEY,
  "childId" TEXT NOT NULL,
  "mistakeId" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "knowledgePoint" JSONB,
  "sourceRef" JSONB,
  "sourceQuestion" TEXT,
  "sourceStudentAnswer" TEXT,
  "sourceExplanation" TEXT,
  "status" TEXT NOT NULL DEFAULT 'AWAITING',
  "suspendedReason" TEXT,
  "repetition" INTEGER NOT NULL DEFAULT 0,
  "easeFactor" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
  "intervalDays" INTEGER NOT NULL DEFAULT 1,
  "firstReviewDate" DATE NOT NULL,
  "nextReviewDate" DATE NOT NULL,
  "plannedDate" DATE,
  "version" INTEGER NOT NULL DEFAULT 1,
  "sourceVersion" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 同题重复收录不产生重复复习项（拍板 1 的下游效果）：唯一约束兜底幂等建调度。
CREATE UNIQUE INDEX "ReviewSchedule_childId_mistakeId_key"
  ON "review"."ReviewSchedule"("childId", "mistakeId");

CREATE INDEX "ReviewSchedule_childId_status_nextReviewDate_idx"
  ON "review"."ReviewSchedule"("childId", "status", "nextReviewDate");

CREATE INDEX "ReviewSchedule_status_plannedDate_idx"
  ON "review"."ReviewSchedule"("status", "plannedDate");

CREATE TABLE "review"."ReviewScheduleTransition" (
  "id" TEXT PRIMARY KEY,
  "scheduleId" TEXT NOT NULL REFERENCES "review"."ReviewSchedule"("id"),
  "seq" INTEGER NOT NULL,
  "fromStatus" TEXT,
  "toStatus" TEXT NOT NULL,
  "reason" TEXT,
  "occurredAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "ReviewScheduleTransition_scheduleId_seq_key"
  ON "review"."ReviewScheduleTransition"("scheduleId", "seq");

CREATE INDEX "ReviewScheduleTransition_scheduleId_occurredAt_idx"
  ON "review"."ReviewScheduleTransition"("scheduleId", "occurredAt");

CREATE TABLE "review"."ReviewAttempt" (
  "id" TEXT PRIMARY KEY,
  "scheduleId" TEXT REFERENCES "review"."ReviewSchedule"("id"),
  "childId" TEXT NOT NULL,
  "mistakeId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'GENERATING',
  "question" TEXT,
  "standardAnswer" TEXT,
  "judgeable" BOOLEAN NOT NULL DEFAULT false,
  "hint" TEXT,
  "explanation" TEXT,
  "mainKnowledgePoint" JSONB,
  "generationModel" TEXT,
  "result" TEXT,
  "judgingMode" TEXT,
  "hintUsed" BOOLEAN NOT NULL DEFAULT false,
  "answerText" TEXT,
  "answerImageId" TEXT,
  "errorCode" TEXT,
  "genAttempts" INTEGER NOT NULL DEFAULT 0,
  "genNextAt" TIMESTAMP(3) WITH TIME ZONE,
  "genClaimedAt" TIMESTAMP(3) WITH TIME ZONE,
  "genClaimOwner" TEXT,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "submittedAt" TIMESTAMP(3) WITH TIME ZONE,
  "judgedAt" TIMESTAMP(3) WITH TIME ZONE
);

CREATE INDEX "ReviewAttempt_childId_createdAt_idx"
  ON "review"."ReviewAttempt"("childId", "createdAt");

CREATE INDEX "ReviewAttempt_scheduleId_idx"
  ON "review"."ReviewAttempt"("scheduleId");

-- 生成 worker 按 (status, genNextAt) 领取待生成任务
CREATE INDEX "ReviewAttempt_status_genNextAt_idx"
  ON "review"."ReviewAttempt"("status", "genNextAt");

CREATE TABLE "review"."ReviewDailyPlan" (
  "childId" TEXT NOT NULL,
  "planDate" DATE NOT NULL,
  "plannedCount" INTEGER NOT NULL,
  "publishedAt" TIMESTAMP(3) WITH TIME ZONE,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("childId", "planDate")
);

CREATE INDEX "ReviewDailyPlan_planDate_idx" ON "review"."ReviewDailyPlan"("planDate");

CREATE TABLE "review"."ReviewImage" (
  "id" TEXT PRIMARY KEY,
  "childId" TEXT NOT NULL,
  "storageKey" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "ReviewImage_childId_createdAt_idx"
  ON "review"."ReviewImage"("childId", "createdAt");

CREATE TABLE "review"."ConsumedEvent" (
  "eventId" TEXT PRIMARY KEY,
  "eventType" TEXT NOT NULL,
  "childId" TEXT,
  "consumedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
