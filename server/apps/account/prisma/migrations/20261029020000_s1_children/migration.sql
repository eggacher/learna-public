ALTER TABLE account."Child"
 ADD COLUMN "avatarUrl" TEXT,
 ADD COLUMN "textbookMath" TEXT,
 ADD COLUMN "textbookEnglish" TEXT,
 ADD COLUMN "reviewLimit" INTEGER NOT NULL DEFAULT 10 CHECK ("reviewLimit" BETWEEN 10 AND 100),
 ADD COLUMN "pendingReviewLimit" INTEGER CHECK ("pendingReviewLimit" BETWEEN 10 AND 100),
 ADD COLUMN "pendingEffectiveFrom" DATE,
 ADD COLUMN "guardianConsentAt" TIMESTAMPTZ(3),
 ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
