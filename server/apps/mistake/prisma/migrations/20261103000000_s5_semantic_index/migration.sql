-- S5 R 小步：语义切片、向量与索引任务（派生数据，可重建）。
-- 依赖库级扩展 vector / pg_trgm（需超级用户在 infra/postgres/01-init-schemas-users.sql 建好）。
-- 扩展装在 public，而迁移默认 search_path 只有 mistake，故显式带上 public 才能解析 vector 类型。
SET search_path TO mistake, public;

-- CreateTable

CREATE TABLE "MistakeChunk" (
    "id" TEXT NOT NULL,
    "mistakeId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "chunkType" TEXT NOT NULL,
    "parentChunkId" TEXT,
    "text" TEXT NOT NULL,
    "textHash" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "knowledgePointPath" TEXT NOT NULL,
    "strategyVersion" TEXT NOT NULL,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakeChunk_pkey" PRIMARY KEY ("id")
);


CREATE TABLE "MistakeChunkVector" (
    "chunkId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "mistakeId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dim" INTEGER NOT NULL,
    "inputHash" TEXT NOT NULL,
    "strategyVersion" TEXT NOT NULL,
    "embedding" vector,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakeChunkVector_pkey" PRIMARY KEY ("chunkId")
);


CREATE TABLE "MistakeIndexJob" (
    "id" TEXT NOT NULL,
    "mistakeId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "strategyVersion" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dim" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimedAt" TIMESTAMP(3),
    "claimOwner" TEXT,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MistakeIndexJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MistakeChunk_childId_isActive_idx" ON "MistakeChunk"("childId", "isActive");

-- CreateIndex
CREATE INDEX "MistakeChunk_mistakeId_strategyVersion_isActive_idx" ON "MistakeChunk"("mistakeId", "strategyVersion", "isActive");

-- CreateIndex
CREATE INDEX "MistakeChunk_childId_textHash_idx" ON "MistakeChunk"("childId", "textHash");

-- CreateIndex
CREATE INDEX "MistakeChunkVector_childId_model_dim_idx" ON "MistakeChunkVector"("childId", "model", "dim");

-- CreateIndex
CREATE INDEX "MistakeChunkVector_mistakeId_idx" ON "MistakeChunkVector"("mistakeId");

-- CreateIndex
CREATE INDEX "MistakeIndexJob_status_claimedAt_idx" ON "MistakeIndexJob"("status", "claimedAt");

-- CreateIndex
CREATE INDEX "MistakeIndexJob_childId_status_idx" ON "MistakeIndexJob"("childId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MistakeIndexJob_mistakeId_strategyVersion_model_key" ON "MistakeIndexJob"("mistakeId", "strategyVersion", "model");

-- AddForeignKey
ALTER TABLE "MistakeChunk" ADD CONSTRAINT "MistakeChunk_parentChunkId_fkey" FOREIGN KEY ("parentChunkId") REFERENCES "MistakeChunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MistakeChunkVector" ADD CONSTRAINT "MistakeChunkVector_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "MistakeChunk"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 全文/关键词路：中文没有词边界，用 pg_trgm 三元组更稳（数字、符号、术语都能命中）
CREATE INDEX "MistakeChunk_text_trgm_idx" ON "MistakeChunk" USING GIN ("text" gin_trgm_ops);

-- 向量路：模型定稿前不加 ANN 索引（不同维度不能共用索引），先精确检索。
