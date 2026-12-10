-- 同一文件重传去重：上传时算 sha256 存列，同孩子同哈希的现存资料直接返回不重复抽取。
-- 存量行 fileHash 为 NULL，天然不参与查重（等值比较不命中）。
ALTER TABLE "material"."MaterialFile" ADD COLUMN "fileHash" TEXT;

-- 查重走 fileHash 等值再 join material 过滤 childId，哈希列单独建索引。
CREATE INDEX "MaterialFile_fileHash_idx" ON "material"."MaterialFile"("fileHash");
