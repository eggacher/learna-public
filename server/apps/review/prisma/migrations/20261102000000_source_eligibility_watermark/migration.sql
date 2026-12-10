CREATE TABLE "review"."SourceEligibilityWatermark" (
  "childId" TEXT NOT NULL,
  "mistakeId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "sourceVersion" INTEGER NOT NULL,
  CONSTRAINT "SourceEligibilityWatermark_pkey" PRIMARY KEY ("childId", "mistakeId")
);
