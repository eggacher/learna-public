-- S34：动画没做成时，把孩子看得懂的那一句原因存下来（此前只进日志，界面只有分类文案）。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "animationFailDetail" TEXT;
