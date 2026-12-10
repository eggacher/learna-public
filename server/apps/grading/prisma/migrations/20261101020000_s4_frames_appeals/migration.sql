-- AlterTable
ALTER TABLE "GradingAppeal" ADD COLUMN     "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "claimOwner" TEXT,
ADD COLUMN     "claimedAt" TIMESTAMP(3),
ADD COLUMN     "resolutionNote" TEXT;

-- AlterTable
ALTER TABLE "GradingReport" ADD COLUMN     "recheckFrameId" TEXT;

-- AlterTable
ALTER TABLE "QuestionFrame" ADD COLUMN     "appealNote" TEXT;

-- CreateTable
CREATE TABLE "QuestionFrameRevision" (
    "id" TEXT NOT NULL,
    "frameId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "bboxX" DOUBLE PRECISION NOT NULL,
    "bboxY" DOUBLE PRECISION NOT NULL,
    "bboxWidth" DOUBLE PRECISION NOT NULL,
    "bboxHeight" DOUBLE PRECISION NOT NULL,
    "result" TEXT NOT NULL,
    "explanation" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionFrameRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuestionFrameRevision_reportId_createdAt_idx" ON "QuestionFrameRevision"("reportId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "QuestionFrameRevision_frameId_revision_key" ON "QuestionFrameRevision"("frameId", "revision");

