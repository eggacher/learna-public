-- 异步收录操作保存孩子确认的含图标记；旧操作保留未知。
ALTER TABLE "mistake"."MistakeCollectionItem" ADD COLUMN "confirmedHasDiagram" BOOLEAN;
