-- 每服务一个 schema + 一个数据库账号（技术决策 D2）：
-- 账号只授权自己的 schema，服务连错库在连接层就失败，不靠纪律。
CREATE ROLE account_user LOGIN PASSWORD 'account_pass';
CREATE SCHEMA account AUTHORIZATION account_user;

CREATE ROLE task_user LOGIN PASSWORD 'task_pass';
CREATE SCHEMA task AUTHORIZATION task_user;

CREATE ROLE grading_user LOGIN PASSWORD 'grading_pass';
CREATE SCHEMA grading AUTHORIZATION grading_user;

CREATE ROLE mistake_user LOGIN PASSWORD 'mistake_pass';
CREATE SCHEMA mistake AUTHORIZATION mistake_user;

CREATE ROLE review_user LOGIN PASSWORD 'review_pass';
CREATE SCHEMA review AUTHORIZATION review_user;

CREATE ROLE insight_user LOGIN PASSWORD 'insight_pass';
CREATE SCHEMA insight AUTHORIZATION insight_user;

CREATE ROLE tutor_user LOGIN PASSWORD 'tutor_pass';
CREATE SCHEMA tutor AUTHORIZATION tutor_user;

CREATE ROLE notify_user LOGIN PASSWORD 'notify_pass';
CREATE SCHEMA notify AUTHORIZATION notify_user;

CREATE ROLE material_user LOGIN PASSWORD 'material_pass';
CREATE SCHEMA material AUTHORIZATION material_user;

-- 错题本语义检索依赖的扩展（D2：向量沿用 pgvector）。
-- 扩展是库级、需要超级用户，因此只能在这里建；已有数据卷不会重跑初始化脚本，老环境手工执行：
--   psql -U learna -d learna -c 'CREATE EXTENSION IF NOT EXISTS vector SCHEMA mistake; CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA mistake;'
-- 特意装进 mistake schema：服务连接的 search_path 只有 mistake，
-- 装在 public 会导致 raw SQL 里的 vector 类型与 similarity() 解析不到。
CREATE EXTENSION IF NOT EXISTS vector SCHEMA mistake;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA mistake;

-- S13 教辅检索（ADR-0003）：向量沿用 pgvector，关键词双路沿用 pg_trgm。
-- 注意：这两个扩展是库级、只能安装一次，上面已装进 mistake schema，
-- material 无法重复安装、只能复用——除了迁移里 search_path 显式带 mistake，
-- 还须授予 material_user 对 mistake schema 的 USAGE（否则类型解析直接跳过该 schema）。
GRANT USAGE ON SCHEMA mistake TO material_user;
-- 已有数据卷不会重跑初始化脚本，老环境手工执行 mistake 那两行即可。
