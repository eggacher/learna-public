-- 批改侧给的知识点候选名：只作分类提示（S4 的 knowledgePointName 不作准，
-- 最终归类仍由分类器在骨架树里挑），因此单独存一列而不写进 knowledgePointId。
ALTER TABLE "mistake"."MistakeSource" ADD COLUMN "knowledgePointHint" TEXT;
