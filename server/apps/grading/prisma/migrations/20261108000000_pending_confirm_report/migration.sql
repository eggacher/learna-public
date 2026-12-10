-- GPU 档健康判据未过时，报告转「待预览确认」并引用自动保存的预览快照。
ALTER TABLE "grading"."GradingReport" ADD COLUMN "pendingPreviewId" TEXT;
ALTER TABLE "grading"."GradingReport"
  ADD CONSTRAINT "GradingReport_pendingPreviewId_fkey" FOREIGN KEY ("pendingPreviewId")
  REFERENCES "grading"."GradingGpuPreview"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "GradingReport_pendingPreviewId_idx" ON "grading"."GradingReport"("pendingPreviewId");
