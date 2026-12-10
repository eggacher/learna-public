-- 听写候选按「最近确认优先」排序需要确认时间：确认动作（DRAFT → CONFIRMED）时回填。
SET search_path TO material, public;

ALTER TABLE "Material" ADD COLUMN "confirmedAt" TIMESTAMP(3);
