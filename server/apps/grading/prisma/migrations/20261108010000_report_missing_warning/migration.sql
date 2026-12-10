-- 切题存在遗漏风险时仍自动批改，在报告中保留可见提示。
ALTER TABLE "grading"."GradingReport" ADD COLUMN "possibleMissingQuestions" BOOLEAN NOT NULL DEFAULT false;
