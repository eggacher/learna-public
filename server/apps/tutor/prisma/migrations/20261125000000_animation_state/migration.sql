-- 动画生成结果属于具体回复，不能只依赖进程内状态。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "animationState" TEXT;
