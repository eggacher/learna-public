-- 为已有占用生成独立凭据；解除并重新获取后旧凭据不再有效。
ALTER TABLE "task"."TaskOccupancy" ADD COLUMN "leaseId" TEXT;
UPDATE "task"."TaskOccupancy" SET "leaseId" = gen_random_uuid()::text;
ALTER TABLE "task"."TaskOccupancy" ALTER COLUMN "leaseId" SET NOT NULL;
