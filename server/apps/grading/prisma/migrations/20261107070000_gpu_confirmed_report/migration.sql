-- 确认后固定预览和题框快照，避免重跑增强导致坐标失配。
ALTER TABLE "grading"."GradingGpuPreview" ADD COLUMN "confirmedAt" TIMESTAMP(3);
ALTER TABLE "grading"."GradingReport"
  ADD COLUMN "gpuPreviewId" TEXT,
  ADD COLUMN "confirmedGpuQuestions" JSONB;
CREATE UNIQUE INDEX "GradingReport_gpuPreviewId_key" ON "grading"."GradingReport"("gpuPreviewId");
ALTER TABLE "grading"."GradingReport"
  ADD CONSTRAINT "GradingReport_gpuPreviewId_fkey" FOREIGN KEY ("gpuPreviewId")
  REFERENCES "grading"."GradingGpuPreview"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
