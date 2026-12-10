-- S7 A 步：学情投影与周报首版表结构（手写 SQL，与 prisma/schema.prisma 对齐）。
-- 学情是可重算的投影，周报是不可回改的快照；样本全量保留，5 条只是展示窗口。

CREATE TABLE "insight"."KnowledgePointMastery" (
  "childId" TEXT NOT NULL,
  "knowledgePointId" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "level" TEXT NOT NULL DEFAULT 'INSUFFICIENT_DATA',
  "recentAccuracy" DOUBLE PRECISION,
  "sampleCount" INTEGER NOT NULL DEFAULT 0,
  "lastRecalculatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "KnowledgePointMastery_pkey" PRIMARY KEY ("childId", "knowledgePointId")
);

-- 学情页按学科过滤并按孩子取全部行，两列联合索引够用
CREATE INDEX "KnowledgePointMastery_childId_subject_idx"
  ON "insight"."KnowledgePointMastery"("childId", "subject");

CREATE TABLE "insight"."MasterySample" (
  "id" TEXT PRIMARY KEY,
  "childId" TEXT NOT NULL,
  "knowledgePointId" TEXT,
  "scheduleId" TEXT NOT NULL,
  "mistakeId" TEXT NOT NULL,
  "correct" BOOLEAN NOT NULL DEFAULT false,
  "hintUsed" BOOLEAN NOT NULL DEFAULT false,
  "attemptedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 重算按「孩子 + 知识点 + 作答时间」取最近窗口
CREATE INDEX "MasterySample_childId_knowledgePointId_attemptedAt_idx"
  ON "insight"."MasterySample"("childId", "knowledgePointId", "attemptedAt");
-- 周报按「孩子 + 时间窗」统计作答数
CREATE INDEX "MasterySample_childId_attemptedAt_idx"
  ON "insight"."MasterySample"("childId", "attemptedAt");
-- 调度取消要按 scheduleId 批量作废
CREATE INDEX "MasterySample_scheduleId_idx"
  ON "insight"."MasterySample"("scheduleId");
-- 申诉暂停/恢复按 mistakeId 批量暂置或恢复
CREATE INDEX "MasterySample_childId_mistakeId_idx"
  ON "insight"."MasterySample"("childId", "mistakeId");

CREATE TABLE "insight"."MistakeRecord" (
  "mistakeId" TEXT PRIMARY KEY,
  "childId" TEXT NOT NULL,
  "knowledgePointId" TEXT,
  "collectedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
  "removedAt" TIMESTAMP(3) WITH TIME ZONE,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "MistakeRecord_childId_collectedAt_idx"
  ON "insight"."MistakeRecord"("childId", "collectedAt");
CREATE INDEX "MistakeRecord_childId_knowledgePointId_idx"
  ON "insight"."MistakeRecord"("childId", "knowledgePointId");

CREATE TABLE "insight"."WeeklyReport" (
  "reportId" TEXT PRIMARY KEY,
  "childId" TEXT NOT NULL,
  "weekStart" DATE NOT NULL,
  "weekEnd" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "snapshot" JSONB,
  "failureReason" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "generatedAt" TIMESTAMP(3) WITH TIME ZONE,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 重跑幂等依据：一个孩子一周一份，重复生成走 update 而不是新建（拍板 #2）
CREATE UNIQUE INDEX "WeeklyReport_childId_weekStart_key"
  ON "insight"."WeeklyReport"("childId", "weekStart");
CREATE INDEX "WeeklyReport_childId_weekStart_idx"
  ON "insight"."WeeklyReport"("childId", "weekStart");
CREATE INDEX "WeeklyReport_status_weekStart_idx"
  ON "insight"."WeeklyReport"("status", "weekStart");

CREATE TABLE "insight"."ChildRegistry" (
  "childId" TEXT PRIMARY KEY,
  "gradeLevel" TEXT,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "insight"."ConsumedEvent" (
  "eventId" TEXT PRIMARY KEY,
  "eventType" TEXT NOT NULL,
  "childId" TEXT,
  "consumedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
