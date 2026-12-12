-- S35：孩子这一轮讲的题（拍图题的转写或指回上一题时的逐字摘录），动画取题面优先用它。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "problemText" TEXT;
