-- 历史 false 均不可信，保持未知，等待题图补判。
ALTER TABLE "mistake"."MistakeEntry" ADD COLUMN "diagramAssessmentStatus" TEXT NOT NULL DEFAULT 'UNKNOWN';
