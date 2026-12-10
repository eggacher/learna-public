-- 「对照原题」需要原题题干与来源引用：契约里 ReviewAttemptView 早就承诺了这两个字段，
-- 实现却一直返回 null（举一反三没有调度可回查，所以必须落在作答自己身上）。
ALTER TABLE "review"."ReviewAttempt"
  ADD COLUMN "sourceQuestion" TEXT,
  ADD COLUMN "sourceRef" JSONB;
