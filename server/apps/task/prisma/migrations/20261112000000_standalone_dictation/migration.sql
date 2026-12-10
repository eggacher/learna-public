-- 历史听写保持原作业语义，新发起的独立听写由调用方显式标记。
ALTER TABLE "task"."Task" ADD COLUMN "standaloneDictation" BOOLEAN NOT NULL DEFAULT false;
