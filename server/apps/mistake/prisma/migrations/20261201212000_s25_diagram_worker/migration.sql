-- 判图任务可恢复，失败保留未知并退避。
ALTER TABLE "mistake"."MistakeEntry"
  ADD COLUMN "diagramAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "diagramNextAt" TIMESTAMP(3),
  ADD COLUMN "diagramClaimedAt" TIMESTAMP(3),
  ADD COLUMN "diagramClaimOwner" TEXT;
