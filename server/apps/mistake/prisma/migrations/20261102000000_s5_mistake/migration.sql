-- S5 错题本：收录操作、正式错题、来源资格、知识点树、拍题照片、事件去重。
-- schema/账号由 infra/postgres/01-init-schemas-users.sql 建立并授权，这里不写 CREATE SCHEMA（同 S4）。

-- CreateTable
CREATE TABLE "MistakeCollection" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "claimedAt" TIMESTAMP(3),
    "claimOwner" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakeCollection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MistakeCollectionItem" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "clientItemId" TEXT NOT NULL,
    "retryOfItemId" TEXT,
    "sourceType" TEXT NOT NULL,
    "reportId" TEXT,
    "frameId" TEXT,
    "photoId" TEXT,
    "expectedRevision" INTEGER,
    "confirmedQuestion" TEXT,
    "confirmedStudentAnswer" TEXT,
    "confirmedSubject" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "errorCode" TEXT,
    "mistakeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakeCollectionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgePoint" (
    "id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "gradeBands" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgePoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MistakeEntry" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "studentAnswer" TEXT NOT NULL DEFAULT '',
    "explanation" TEXT NOT NULL DEFAULT '',
    "hasDiagram" BOOLEAN NOT NULL DEFAULT false,
    "imageStorageKey" TEXT,
    "knowledgePointId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "fingerprint" TEXT NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MistakeSource" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "mistakeId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "reportId" TEXT,
    "frameId" TEXT,
    "photoId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "eligibility" TEXT NOT NULL DEFAULT 'ACTIVE',
    "eligibilityVersion" INTEGER NOT NULL DEFAULT 1,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakeSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MistakePhoto" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakePhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsumedEvent" (
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "childId" TEXT,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsumedEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE UNIQUE INDEX "MistakeCollection_childId_requestKey_key" ON "MistakeCollection"("childId", "requestKey");
CREATE INDEX "MistakeCollection_childId_createdAt_idx" ON "MistakeCollection"("childId", "createdAt");
CREATE INDEX "MistakeCollection_status_idx" ON "MistakeCollection"("status");
CREATE INDEX "MistakeCollectionItem_collectionId_idx" ON "MistakeCollectionItem"("collectionId");
CREATE INDEX "MistakeCollectionItem_childId_status_idx" ON "MistakeCollectionItem"("childId", "status");
CREATE UNIQUE INDEX "KnowledgePoint_path_key" ON "KnowledgePoint"("path");
CREATE INDEX "KnowledgePoint_subject_label_idx" ON "KnowledgePoint"("subject", "label");
CREATE INDEX "MistakeEntry_childId_collectedAt_idx" ON "MistakeEntry"("childId", "collectedAt");
CREATE INDEX "MistakeEntry_childId_subject_status_idx" ON "MistakeEntry"("childId", "subject", "status");
CREATE INDEX "MistakeEntry_childId_fingerprint_idx" ON "MistakeEntry"("childId", "fingerprint");
CREATE UNIQUE INDEX "MistakeSource_childId_sourceType_reportId_frameId_key" ON "MistakeSource"("childId", "sourceType", "reportId", "frameId");
CREATE INDEX "MistakeSource_mistakeId_idx" ON "MistakeSource"("mistakeId");
CREATE INDEX "MistakeSource_childId_reportId_frameId_idx" ON "MistakeSource"("childId", "reportId", "frameId");
CREATE INDEX "MistakePhoto_childId_createdAt_idx" ON "MistakePhoto"("childId", "createdAt");
CREATE INDEX "ConsumedEvent_consumedAt_idx" ON "ConsumedEvent"("consumedAt");

-- AddForeignKey
ALTER TABLE "MistakeCollectionItem" ADD CONSTRAINT "MistakeCollectionItem_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "MistakeCollection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MistakeEntry" ADD CONSTRAINT "MistakeEntry_knowledgePointId_fkey" FOREIGN KEY ("knowledgePointId") REFERENCES "KnowledgePoint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MistakeSource" ADD CONSTRAINT "MistakeSource_mistakeId_fkey" FOREIGN KEY ("mistakeId") REFERENCES "MistakeEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 同一孩子同一来源只允许一条来源映射；DIRECT_PHOTO 没有 reportId/frameId，
-- 上面的复合唯一索引对其无效（NULL 不参与唯一），因此按 photoId 再补一条部分唯一索引。
CREATE UNIQUE INDEX "MistakeSource_childId_photoId_key" ON "MistakeSource"("childId", "photoId") WHERE "photoId" IS NOT NULL;
