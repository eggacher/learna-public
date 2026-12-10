-- S1 小步 A：认证（密码哈希 + refresh 令牌）

-- AlterTable
-- 注册时必填；S0 遗留行允许 NULL（这些旧临时账号无法登录，属预期）
ALTER TABLE "account"."Parent" ADD COLUMN "passwordHash" TEXT;

-- CreateTable
CREATE TABLE "account"."RefreshToken" (
    "id" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "deviceLabel" TEXT NOT NULL DEFAULT 'default',
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "account"."RefreshToken"("tokenHash");
CREATE INDEX "RefreshToken_parentId_idx" ON "account"."RefreshToken"("parentId");

-- AddForeignKey
ALTER TABLE "account"."RefreshToken" ADD CONSTRAINT "RefreshToken_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "account"."Parent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
