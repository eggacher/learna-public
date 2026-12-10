-- CreateTable
CREATE TABLE "GradingImage" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GradingImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GradingReport" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "taskId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "failureCode" TEXT,
    "processedStorageKey" TEXT,
    "preprocessingCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GradingReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionFrame" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "frameIndex" INTEGER NOT NULL,
    "bboxX" DOUBLE PRECISION NOT NULL,
    "bboxY" DOUBLE PRECISION NOT NULL,
    "bboxWidth" DOUBLE PRECISION NOT NULL,
    "bboxHeight" DOUBLE PRECISION NOT NULL,
    "question" TEXT NOT NULL DEFAULT '',
    "studentAnswer" TEXT NOT NULL DEFAULT '',
    "result" TEXT NOT NULL DEFAULT 'PENDING',
    "explanation" TEXT NOT NULL DEFAULT '',
    "errorReason" TEXT,
    "knowledgePointName" TEXT,
    "appealStatus" TEXT NOT NULL DEFAULT 'NONE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionFrame_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GradingRequest" (
    "childId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GradingRequest_pkey" PRIMARY KEY ("childId","requestKey")
);

-- CreateTable
CREATE TABLE "GradingAppeal" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "frameId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "note" TEXT,
    "supplementaryImageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'APPEALING',
    "previousResult" TEXT NOT NULL,
    "newResult" TEXT,
    "revision" INTEGER NOT NULL,
    "inputHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "GradingAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GradingImage_childId_createdAt_idx" ON "GradingImage"("childId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GradingReport_imageId_key" ON "GradingReport"("imageId");

-- CreateIndex
CREATE INDEX "GradingReport_childId_createdAt_idx" ON "GradingReport"("childId", "createdAt");

-- CreateIndex
CREATE INDEX "GradingReport_status_idx" ON "GradingReport"("status");

-- CreateIndex
CREATE INDEX "QuestionFrame_childId_idx" ON "QuestionFrame"("childId");

-- CreateIndex
CREATE UNIQUE INDEX "QuestionFrame_reportId_frameIndex_key" ON "QuestionFrame"("reportId", "frameIndex");

-- CreateIndex
CREATE INDEX "GradingAppeal_frameId_createdAt_idx" ON "GradingAppeal"("frameId", "createdAt");

-- CreateIndex
CREATE INDEX "GradingAppeal_childId_idx" ON "GradingAppeal"("childId");

-- AddForeignKey
ALTER TABLE "GradingReport" ADD CONSTRAINT "GradingReport_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "GradingImage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionFrame" ADD CONSTRAINT "QuestionFrame_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "GradingReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

