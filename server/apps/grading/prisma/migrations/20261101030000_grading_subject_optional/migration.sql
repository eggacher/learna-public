-- 学科改由模型识别：建单时可为空，判题完成后回填。
ALTER TABLE "grading"."GradingReport" ALTER COLUMN "subject" DROP NOT NULL;
