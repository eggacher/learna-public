CREATE TABLE "insight"."ClassificationCorrection" (
  "id" TEXT NOT NULL, "childId" TEXT NOT NULL, "mistakeId" TEXT NOT NULL,
  "previousKnowledgePointId" TEXT NOT NULL, "correctedAt" TIMESTAMP(3) NOT NULL,
  "version" INTEGER NOT NULL, CONSTRAINT "ClassificationCorrection_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClassificationCorrection_childId_mistakeId_version_idx" ON "insight"."ClassificationCorrection"("childId", "mistakeId", "version");
