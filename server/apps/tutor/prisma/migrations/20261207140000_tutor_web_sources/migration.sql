-- 联网查资料：回应消息附带来源链接与实际查询词，供孩子端展示、家长核对。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "webSources" JSONB;
