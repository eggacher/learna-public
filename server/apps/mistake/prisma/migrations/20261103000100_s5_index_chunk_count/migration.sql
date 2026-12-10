-- 索引任务记录产出的块数，便于排查「收录了但搜不到」。
ALTER TABLE "MistakeIndexJob" ADD COLUMN "chunkCount" INTEGER NOT NULL DEFAULT 0;
