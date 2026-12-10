-- 多区域切题兼容迁移；历史题目继续沿用单框。
ALTER TABLE "grading"."QuestionFrame" ADD COLUMN "contentRegions" JSONB;
ALTER TABLE "grading"."QuestionFrameRevision" ADD COLUMN "contentRegions" JSONB;
