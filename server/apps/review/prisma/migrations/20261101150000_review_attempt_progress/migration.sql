-- 判定更正与作废需要「判定前」的进度快照才能回滚重算（AC-028 可追溯）。
-- 只记是否真的推进过：UNDETERMINED、用过提示、无效生成题都不推进，回滚时不能误伤。
ALTER TABLE "review"."ReviewAttempt"
  ADD COLUMN "progressBefore" JSONB,
  ADD COLUMN "progressApplied" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "invalidatedReason" TEXT;
