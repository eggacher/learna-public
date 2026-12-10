-- 可编辑的题目结构与原始识别结果分开保存，兼容已有正文区域草稿。
ALTER TABLE "grading"."GradingGpuPreview" ADD COLUMN "draftPlan" JSONB;
