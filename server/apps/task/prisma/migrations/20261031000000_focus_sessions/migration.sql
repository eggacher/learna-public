-- S3 专注会话：会话表、迁移日志与占用心跳列。
CREATE TABLE "task"."FocusSession" (
  "id" TEXT PRIMARY KEY,
  "taskId" TEXT NOT NULL REFERENCES "task"."Task"("id"),
  "childId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'RUNNING',
  "startedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
  "finishedAt" TIMESTAMP(3) WITH TIME ZONE,
  "focusDurationSec" INTEGER,
  "helpDurationSec" INTEGER,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 一任务最多一条未收口会话；收口后可再次开始，历史保留。
CREATE UNIQUE INDEX "FocusSession_taskId_active_key"
  ON "task"."FocusSession"("taskId")
  WHERE "state" <> 'FINISHED';

CREATE INDEX "FocusSession_childId_startedAt_idx" ON "task"."FocusSession"("childId", "startedAt");
CREATE INDEX "FocusSession_taskId_state_idx" ON "task"."FocusSession"("taskId", "state");

CREATE TABLE "task"."FocusSessionTransition" (
  "id" TEXT PRIMARY KEY,
  "sessionId" TEXT NOT NULL REFERENCES "task"."FocusSession"("id"),
  "seq" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT,
  "occurredAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
  "receivedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 同会话内 seq 唯一：客户端重试同 seq 幂等，异动作冲突可判定。
CREATE UNIQUE INDEX "FocusSessionTransition_sessionId_seq_key"
  ON "task"."FocusSessionTransition"("sessionId", "seq");

-- 占用心跳与过期：过期视为异常断开，可被其他设备接管。
ALTER TABLE "task"."TaskOccupancy" ADD COLUMN "lastHeartbeatAt" TIMESTAMP(3) WITH TIME ZONE;
ALTER TABLE "task"."TaskOccupancy" ADD COLUMN "expiresAt" TIMESTAMP(3) WITH TIME ZONE;

-- 存量开发数据按 60 秒超时回填，避免旧占用永久卡死任务。
UPDATE "task"."TaskOccupancy"
   SET "lastHeartbeatAt" = "acquiredAt",
       "expiresAt" = "acquiredAt" + INTERVAL '60 seconds';
