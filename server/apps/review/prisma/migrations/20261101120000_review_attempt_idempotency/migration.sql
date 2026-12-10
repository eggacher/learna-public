-- 作答创建与提交的幂等键（D5：同键同参复用结果、同键异参 409）。
-- 提交键与创建键分开：一次作答可能先创建再提交，两次调用各自带 key。
ALTER TABLE "review"."ReviewAttempt"
  ADD COLUMN "requestKey" TEXT,
  ADD COLUMN "requestHash" TEXT,
  ADD COLUMN "submissionKey" TEXT,
  ADD COLUMN "submissionHash" TEXT;

-- 同一孩子的创建键唯一：并发重试撞键时后到者回读既有作答。
CREATE UNIQUE INDEX "ReviewAttempt_childId_requestKey_key"
  ON "review"."ReviewAttempt" ("childId", "requestKey");
