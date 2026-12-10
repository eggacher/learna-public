-- 固定预览图与候选坐标，后续人工确认必须使用同一张处理图。
CREATE TABLE "grading"."GradingGpuPreview" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "processedStorageKey" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "candidates" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GradingGpuPreview_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GradingGpuPreview_imageId_fkey" FOREIGN KEY ("imageId")
      REFERENCES "grading"."GradingImage"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "GradingGpuPreview_childId_imageId_createdAt_idx"
    ON "grading"."GradingGpuPreview"("childId", "imageId", "createdAt");
