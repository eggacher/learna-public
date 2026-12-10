-- 已收录题目允许等待知识点分类，既有记录保持已分类。
ALTER TABLE "mistake"."MistakeEntry" ALTER COLUMN "knowledgePointId" DROP NOT NULL;
ALTER TABLE "mistake"."MistakeEntry" ADD COLUMN "classificationStatus" TEXT NOT NULL DEFAULT 'PENDING', ADD COLUMN "classificationAttempts" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "classificationNextAt" TIMESTAMP(3), ADD COLUMN "classificationClaimedAt" TIMESTAMP(3), ADD COLUMN "classificationClaimOwner" TEXT, ADD COLUMN "classificationReason" TEXT, ADD COLUMN "classificationRaw" TEXT, ADD COLUMN "classificationModel" TEXT;
UPDATE "mistake"."MistakeEntry" SET "classificationStatus" = 'CLASSIFIED' WHERE "knowledgePointId" IS NOT NULL;
CREATE INDEX "MistakeEntry_classificationStatus_classificationNextAt_idx" ON "mistake"."MistakeEntry" ("classificationStatus", "classificationNextAt");
