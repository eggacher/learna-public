CREATE TABLE "task"."TaskOccupancy" (
  "taskId" TEXT PRIMARY KEY REFERENCES "task"."Task"("id"),
  "deviceId" TEXT NOT NULL,
  "acquiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
