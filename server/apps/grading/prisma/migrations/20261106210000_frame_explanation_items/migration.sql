-- 多小题讲解分段；旧报告与单小题题为空，前端回落整段 explanation。
ALTER TABLE "grading"."QuestionFrame" ADD COLUMN "explanationItems" JSONB;
