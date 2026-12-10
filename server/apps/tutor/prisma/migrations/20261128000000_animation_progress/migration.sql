-- 制作进度随解法落库（S18 拍板 #17）：重进会话、换设备看到的都是同一步，不能只靠推送；动画结束后清空。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "animationProgress" JSONB;
-- 没做成的原因分类：只存孩子能据此决定怎么办的几类，细节留在服务端日志。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "animationFailReason" TEXT;
