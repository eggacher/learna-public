CREATE TABLE "mistake"."ClassificationDelivery" (
  "id" TEXT NOT NULL, "childId" TEXT NOT NULL, "mistakeId" TEXT NOT NULL, "subject" TEXT NOT NULL,
  "knowledgePointId" TEXT NOT NULL, "sourceType" TEXT NOT NULL, "reportId" TEXT, "frameId" TEXT, "photoId" TEXT,
  "revision" INTEGER NOT NULL, "version" INTEGER NOT NULL, "collectedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "publishedAt" TIMESTAMP(3),
  CONSTRAINT "ClassificationDelivery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClassificationDelivery_publishedAt_createdAt_idx" ON "mistake"."ClassificationDelivery"("publishedAt", "createdAt");
