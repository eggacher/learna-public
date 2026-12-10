-- S33：家长人工修正某天某项任务的实际起止（按任务 + 上海日历日唯一）
CREATE TABLE "task"."TaskTimeCorrection" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "startedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskTimeCorrection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TaskTimeCorrection_taskId_date_key" ON "task"."TaskTimeCorrection"("taskId", "date");
CREATE INDEX "TaskTimeCorrection_childId_date_idx" ON "task"."TaskTimeCorrection"("childId", "date");

ALTER TABLE "task"."TaskTimeCorrection" ADD CONSTRAINT "TaskTimeCorrection_taskId_fkey"
    FOREIGN KEY ("taskId") REFERENCES "task"."Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
