CREATE TABLE "mistake"."MistakeImageCopyJob" (
  "mistakeId" TEXT NOT NULL, "childId" TEXT NOT NULL, "reportId" TEXT NOT NULL,
  "frameId" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PENDING', "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAt" TIMESTAMP(3), "claimedAt" TIMESTAMP(3), "claimOwner" TEXT, "errorCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MistakeImageCopyJob_pkey" PRIMARY KEY ("mistakeId")
);
CREATE INDEX "MistakeImageCopyJob_status_nextAt_idx" ON "mistake"."MistakeImageCopyJob"("status", "nextAt");
