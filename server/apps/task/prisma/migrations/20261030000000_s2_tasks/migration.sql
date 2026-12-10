-- 旧普通任务按创建时刻对应的上海日历日回填，保留原有数据。
ALTER TABLE "task"."Task"
  ADD COLUMN "type" TEXT NOT NULL DEFAULT 'REGULAR',
  ADD COLUMN "estimatedMinutes" INTEGER,
  ADD COLUMN "reminderTime" TEXT,
  ADD COLUMN "planDate" DATE,
  ADD COLUMN "completedAt" TIMESTAMPTZ(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "task"."Task" SET "planDate" = (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Shanghai')::date;
CREATE INDEX "Task_childId_status_planDate_idx" ON "task"."Task"("childId", "status", "planDate");
CREATE TABLE "task"."DailyCheckIn" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "taskId" TEXT NOT NULL REFERENCES "task"."Task"("id"),
  "childId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DailyCheckIn_taskId_date_key" UNIQUE ("taskId", "date")
);
