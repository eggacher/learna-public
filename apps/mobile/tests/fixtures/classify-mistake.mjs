/** 仅在隔离门禁库中固定错题知识点，避免复习用例依赖分类模型。 */
import assert from "node:assert/strict";
import { PrismaClient } from "../../../../server/apps/mistake/src/generated/client/index.js";

const databaseUrl = process.env.MISTAKE_DATABASE_URL;
assert.ok(databaseUrl, "缺少门禁错题数据库地址");
const parsed = new URL(databaseUrl);
assert.equal(parsed.hostname, "localhost", "拒绝操作非本机数据库");
assert.equal(parsed.port, "5433", "拒绝操作非门禁数据库");
const mistakeId = process.argv[2];
assert.match(mistakeId ?? "", /^[0-9A-HJKMNP-TV-Z]{26}$/);
const client = new PrismaClient();
try {
  const node = await client.knowledgePoint.findFirstOrThrow({ where: { label: "多位数的乘法" } });
  await client.mistakeEntry.update({
    where: { id: mistakeId },
    data: {
      subject: node.subject,
      knowledgePointId: node.id,
      classificationStatus: "CLASSIFIED",
      classificationReason: null,
      classificationModel: "test-seed",
      classificationClaimedAt: null,
      classificationClaimOwner: null,
      classificationNextAt: null,
      // 移动端复习样例使用门禁替身题，显式构造已确认无图的前提。
      hasDiagram: false,
      diagramAssessmentStatus: "CONFIRMED",
    },
  });
} finally {
  await client.$disconnect();
}
