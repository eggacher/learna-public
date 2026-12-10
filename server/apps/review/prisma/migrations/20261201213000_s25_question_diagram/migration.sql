-- 带图新题只保存程序核对通过的受限模板数据。
ALTER TABLE "review"."ReviewAttempt" ADD COLUMN "questionDiagram" JSONB;
