-- 支持按孩子查找最近预览；同一创建时刻用 id 保持顺序稳定。
CREATE INDEX "GradingGpuPreview_childId_createdAt_id_idx"
    ON "grading"."GradingGpuPreview"("childId", "createdAt", "id");
