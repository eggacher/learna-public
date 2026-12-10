-- 已显示的回应句段写在孩子消息上，重连无需重新发题或依赖单进程内存。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "replyPartialText" TEXT;
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "replyPartialSolution" TEXT;
