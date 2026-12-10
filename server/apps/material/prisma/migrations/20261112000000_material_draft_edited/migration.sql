-- 在线指标埋点：确认页是否被实际修改过（E 步「确认页修改率」）
SET search_path TO material, public;
ALTER TABLE "Material" ADD COLUMN "draftEdited" BOOLEAN NOT NULL DEFAULT false;
