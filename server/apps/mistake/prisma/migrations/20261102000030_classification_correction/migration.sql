CREATE TABLE "mistake"."ClassificationCorrection" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "mistakeId" TEXT NOT NULL,
    "previousKnowledgePointId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),
    CONSTRAINT "ClassificationCorrection_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClassificationCorrection_childId_mistakeId_createdAt_idx" ON "mistake"."ClassificationCorrection"("childId", "mistakeId", "createdAt");
CREATE INDEX "ClassificationCorrection_publishedAt_createdAt_idx" ON "mistake"."ClassificationCorrection"("publishedAt", "createdAt");
