-- 每轮决策记录（S32）：分支、会话工具结果与取证状态落在回应消息上，随消息生命周期，不另做清理。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "turnTrace" JSONB;
