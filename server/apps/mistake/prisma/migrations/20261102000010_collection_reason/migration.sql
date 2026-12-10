-- 区分错误证据与用户主动巩固，历史来源保持原语义。
ALTER TABLE "mistake"."MistakeCollectionItem" ADD COLUMN "collectionReason" TEXT NOT NULL DEFAULT 'WRONG';
ALTER TABLE "mistake"."MistakeSource" ADD COLUMN "collectionReason" TEXT NOT NULL DEFAULT 'WRONG';
ALTER TABLE "mistake"."MistakeSource" ADD COLUMN "currentResult" TEXT;
