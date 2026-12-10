-- S0 初始迁移：账号与档案 schema（手工编写，与 schema.prisma 对齐）

-- CreateTable
CREATE TABLE "account"."Parent" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Parent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account"."Child" (
    "id" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "gradeLevel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Child_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account"."ConsumedEvent" (
    "eventId" TEXT NOT NULL,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsumedEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "account"."S0DebugEvent" (
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "childId" TEXT,
    "traceId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "S0DebugEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Parent_username_key" ON "account"."Parent"("username");
CREATE INDEX "Child_parentId_idx" ON "account"."Child"("parentId");

-- AddForeignKey
ALTER TABLE "account"."Child" ADD CONSTRAINT "Child_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "account"."Parent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
