-- AlterTable
ALTER TABLE "GradingReport" ADD COLUMN     "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "claimOwner" TEXT,
ADD COLUMN     "claimedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "QuestionFrame" ADD COLUMN     "confidence" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "GradingAttempt" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "provider" TEXT,
    "modelVersion" TEXT,
    "errorCode" TEXT,
    "errorDetail" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "GradingAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GradingAttempt_reportId_attemptNo_idx" ON "GradingAttempt"("reportId", "attemptNo");

-- CreateIndex
CREATE INDEX "GradingAttempt_childId_startedAt_idx" ON "GradingAttempt"("childId", "startedAt");

