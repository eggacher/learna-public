-- 同一题框可拆收多条小题来源（INDEPENDENT），来源唯一键扩到小题粒度。
ALTER TABLE "MistakeSource" ADD COLUMN "frameItemLabel" TEXT NOT NULL DEFAULT '';
DROP INDEX "MistakeSource_childId_sourceType_reportId_frameId_key";
CREATE UNIQUE INDEX "MistakeSource_childId_sourceType_reportId_frameId_frameItemLabel_key" ON "MistakeSource"("childId", "sourceType", "reportId", "frameId", "frameItemLabel");
