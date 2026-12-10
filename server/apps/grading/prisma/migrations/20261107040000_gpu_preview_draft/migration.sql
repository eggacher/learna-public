-- 预览草稿独立于原始候选，版本号用于阻止多设备覆盖较新的调整。
ALTER TABLE "grading"."GradingGpuPreview"
  ADD COLUMN "draftRegions" JSONB,
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
