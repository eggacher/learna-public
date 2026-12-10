-- 多小题依附关系：INDEPENDENT 各自独立成题（错题本可拆收错项），SHARED 共享材料整框收录。
ALTER TABLE "grading"."QuestionFrame" ADD COLUMN "itemRelation" TEXT;
