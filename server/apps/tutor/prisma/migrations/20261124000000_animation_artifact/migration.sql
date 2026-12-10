-- S18 讲解动画（B 步）：动画产物表 + 消息侧动画卡引用（拍板 #13 方案 B：解法先落先达，卡后补）。
ALTER TABLE "tutor"."ChatMessage" ADD COLUMN "animationRef" TEXT;

CREATE TABLE "tutor"."AnimationArtifact" (
    "artifactId" TEXT NOT NULL,
    -- sha256(题型\n题面)，唯一：并发同题只生成一份，后到者等状态
    "fingerprint" TEXT NOT NULL,
    -- chicken-rabbit / general-horse / auto（自动生成）
    "model" TEXT NOT NULL,
    -- 过验证的 SceneScript v1（contracts）；GENERATING/ABANDONED 时为空
    "sceneScript" JSONB,
    -- 渲染产物 OSS 键：animation/{fingerprint}.html；READY 后非空
    "ossKey" TEXT,
    -- GENERATING → READY（过验证）/ ABANDONED（超预算/验证不过，无卡）
    "status" TEXT NOT NULL DEFAULT 'GENERATING',
    -- 验证失败的可读理由（回炉与排障用），READY 后清空
    "verifyIssues" JSONB,
    -- 生成用的模型/模板标识（排障：看得出是快道还是自动道）
    "modelVersion" TEXT,
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,

    CONSTRAINT "AnimationArtifact_pkey" PRIMARY KEY ("artifactId")
);

-- 内容寻址的读路径（同题二刷秒回）靠唯一约束；后台扫描在途产物按状态过滤
CREATE UNIQUE INDEX "AnimationArtifact_fingerprint_key"
  ON "tutor"."AnimationArtifact"("fingerprint");
