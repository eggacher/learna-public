-- S9 通知：设备绑定、待推送队列、消费去重（手写迁移，与 schema.prisma 对齐）

CREATE TABLE "notify"."DeviceRegistration" (
    "deviceId" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unboundAt" TIMESTAMP(3),
    "requestKey" TEXT,

    CONSTRAINT "DeviceRegistration_pkey" PRIMARY KEY ("deviceId")
);

-- RegistrationID 全局唯一：同一台设备换账号登录时是「迁移绑定」而不是新建一条
CREATE UNIQUE INDEX "DeviceRegistration_registrationId_key" ON "notify"."DeviceRegistration"("registrationId");
CREATE UNIQUE INDEX "DeviceRegistration_accountId_requestKey_key" ON "notify"."DeviceRegistration"("accountId", "requestKey");
CREATE INDEX "DeviceRegistration_accountId_unboundAt_idx" ON "notify"."DeviceRegistration"("accountId", "unboundAt");
CREATE INDEX "DeviceRegistration_lastSeenAt_idx" ON "notify"."DeviceRegistration"("lastSeenAt");

CREATE TABLE "notify"."NotificationOutbox" (
    "outboxId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "targetDate" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "providerMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("outboxId")
);

CREATE UNIQUE INDEX "NotificationOutbox_kind_childId_targetDate_key" ON "notify"."NotificationOutbox"("kind", "childId", "targetDate");
CREATE INDEX "NotificationOutbox_status_scheduledFor_idx" ON "notify"."NotificationOutbox"("status", "scheduledFor");

CREATE TABLE "notify"."ConsumedEvent" (
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "childId" TEXT,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsumedEvent_pkey" PRIMARY KEY ("eventId")
);
