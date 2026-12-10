-- 老报告的重新入队时间不可还原，保持 NULL；仅新报告使用数据库默认时间。
ALTER TABLE "grading"."GradingReport" ADD COLUMN "queuedAt" TIMESTAMP(3);
ALTER TABLE "grading"."GradingReport" ALTER COLUMN "queuedAt" SET DEFAULT CURRENT_TIMESTAMP;
