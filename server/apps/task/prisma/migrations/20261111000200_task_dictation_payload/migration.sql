-- S13 听写任务：词表快照与最近一次逐词结果一起放 payload（仅 DICTATION 任务非空）。
ALTER TABLE "Task" ADD COLUMN "payload" JSONB;
