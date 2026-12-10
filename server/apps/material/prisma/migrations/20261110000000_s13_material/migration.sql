-- S13 教辅资料：资料、文件、板块、条目、向量块、评测快照。
-- schema/账号由 infra/postgres/01-init-schemas-users.sql 建立并授权（material_user/material），
-- vector 与 pg_trgm 扩展也在那里建进 material schema；这里不写 CREATE SCHEMA / CREATE EXTENSION（同 S5）。
-- 老库的 pgvector 对象不在 public：扩展是库级只能装一次，init 脚本把它装进了
-- mistake schema，material 无法重复安装，只能复用——search_path 显式带上 mistake
-- 才能解析 vector 类型（pg_trgm 各库已各自装进 material，不影响）。
SET search_path TO material, mistake, public;

-- CreateTable
CREATE TABLE "Material" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "sourceType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "failureCode" TEXT,
    "claimedAt" TIMESTAMP(3),
    "claimOwner" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialFile" (
    "id" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileType" TEXT NOT NULL,
    "pageCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaterialFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialSection" (
    "id" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "MaterialSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialEntry" (
    "id" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "MaterialEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialChunk" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "embedding" vector,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "modelTag" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaterialChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvalRun" (
    "id" TEXT NOT NULL,
    "layer" TEXT NOT NULL,
    "metrics" JSONB NOT NULL,
    "goldenSetVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvalRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Material_childId_status_createdAt_idx" ON "Material"("childId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "MaterialFile_materialId_idx" ON "MaterialFile"("materialId");

-- CreateIndex
CREATE INDEX "MaterialSection_materialId_order_idx" ON "MaterialSection"("materialId", "order");

-- CreateIndex
CREATE INDEX "MaterialEntry_materialId_sectionId_order_idx" ON "MaterialEntry"("materialId", "sectionId", "order");

-- CreateIndex
CREATE INDEX "MaterialEntry_kind_idx" ON "MaterialEntry"("kind");

-- CreateIndex
CREATE INDEX "MaterialChunk_entryId_idx" ON "MaterialChunk"("entryId");

-- CreateIndex
CREATE INDEX "MaterialChunk_materialId_status_idx" ON "MaterialChunk"("materialId", "status");

-- CreateIndex
CREATE INDEX "EvalRun_layer_createdAt_idx" ON "EvalRun"("layer", "createdAt" DESC);

-- 检索层的板块名规范化匹配要快：listening path 按 (childId, label) 找候选资料
CREATE INDEX "MaterialSection_label_idx" ON "MaterialSection"("label");

-- AddForeignKeys
ALTER TABLE "MaterialFile" ADD CONSTRAINT "MaterialFile_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaterialSection" ADD CONSTRAINT "MaterialSection_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaterialEntry" ADD CONSTRAINT "MaterialEntry_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaterialEntry" ADD CONSTRAINT "MaterialEntry_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "MaterialSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaterialChunk" ADD CONSTRAINT "MaterialChunk_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "MaterialEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaterialChunk" ADD CONSTRAINT "MaterialChunk_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
