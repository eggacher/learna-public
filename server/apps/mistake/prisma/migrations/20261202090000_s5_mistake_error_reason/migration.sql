-- 错题详情补「错因」：收录时把批改侧判定的 errorReason 一并留存，
-- 与 explanation（解题思路）分开存；拍题来源和老数据留空，不臆造。
ALTER TABLE "mistake"."MistakeEntry" ADD COLUMN "errorReason" TEXT;
