-- 拍题来源补 AI 推断错因：推断结果与批改错因分栏，任务表支持失败退避与人工清除。
ALTER TABLE "mistake"."MistakeEntry"
  ADD COLUMN "inferredErrorReason" TEXT,
  ADD COLUMN "inferredErrorType" TEXT,
  ADD COLUMN "inferredErrorStatus" TEXT NOT NULL DEFAULT 'NONE';

CREATE TABLE "mistake"."MistakeInferenceJob" (
  "mistakeId"  TEXT NOT NULL,
  "childId"    TEXT NOT NULL,
  "status"     TEXT NOT NULL DEFAULT 'PENDING',
  "attempts"   INTEGER NOT NULL DEFAULT 0,
  "nextAt"     TIMESTAMP(3),
  "claimedAt"  TIMESTAMP(3),
  "claimOwner" TEXT,
  "errorCode"  TEXT,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MistakeInferenceJob_pkey" PRIMARY KEY ("mistakeId")
);

CREATE INDEX "MistakeInferenceJob_status_nextAt_idx"
  ON "mistake"."MistakeInferenceJob"("status", "nextAt");
CREATE INDEX "MistakeInferenceJob_childId_status_idx"
  ON "mistake"."MistakeInferenceJob"("childId", "status");
