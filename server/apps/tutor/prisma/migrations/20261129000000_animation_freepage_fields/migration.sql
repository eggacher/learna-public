-- S23 自由页道：产物表区分场景脚本与自由页。
-- kind 缺省 scene：旧数据全部视作场景脚本，行为不变。
ALTER TABLE "tutor"."AnimationArtifact" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'scene';
-- pageSource：模型页面的源文，自由页的权威数据；对象存储上的 HTML 只是渲染快照。自由页 READY 后非空。
ALTER TABLE "tutor"."AnimationArtifact" ADD COLUMN "pageSource" TEXT;
-- pageMeta：自由页元信息（标题、幕数、提示版本）。
ALTER TABLE "tutor"."AnimationArtifact" ADD COLUMN "pageMeta" JSONB;
-- checkReport：每项检查的结果、越界记录、调用数、耗时、token。
ALTER TABLE "tutor"."AnimationArtifact" ADD COLUMN "checkReport" JSONB;
