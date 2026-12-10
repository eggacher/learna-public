-- S13 听写卡片：回应消息携带词表快照（唯一命中）或候选列表（多候选）。
ALTER TABLE "ChatMessage" ADD COLUMN "dictationCard" JSONB;
