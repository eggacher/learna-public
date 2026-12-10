/** 仅在隔离门禁库中为指定错题准备到期排期，供真实链路测试使用。 */
import assert from "node:assert/strict";
import { PrismaClient } from "../../../../server/apps/review/src/generated/client/index.js";

const databaseUrl = process.env.REVIEW_DATABASE_URL;
assert.ok(databaseUrl, "缺少门禁复习数据库地址");
const parsed = new URL(databaseUrl);
assert.equal(parsed.hostname, "localhost", "拒绝操作非本机数据库");
assert.equal(parsed.port, "5433", "拒绝操作非门禁数据库");
const [childId, mistakeId, detailJson] = process.argv.slice(2);
assert.match(childId ?? "", /^[0-9A-HJKMNP-TV-Z]{26}$/);
assert.match(mistakeId ?? "", /^[0-9A-HJKMNP-TV-Z]{26}$/);
const detail = JSON.parse(detailJson ?? "null");
assert.ok(detail?.knowledgePoint?.knowledgePointId, "缺少已确认知识点");
assert.equal(detail.childId, childId, "题目与孩子不匹配");
assert.equal(detail.mistakeId, mistakeId, "错题标识不匹配");
const client = new PrismaClient();
try {
  const schedule = await client.reviewSchedule.upsert({
    where: { childId_mistakeId: { childId, mistakeId } },
    create: {
      id: mistakeId,
      childId,
      mistakeId,
      subject: detail.subject,
      knowledgePoint: detail.knowledgePoint,
      sourceRef: detail.sources[0]?.sourceRef,
      sourceQuestion: detail.question,
      sourceStudentAnswer: detail.studentAnswer,
      sourceExplanation: detail.explanation,
      firstReviewDate: new Date("2000-01-01T00:00:00Z"),
      nextReviewDate: new Date("2000-01-01T00:00:00Z"),
      status: "AWAITING",
    },
    update: {
      firstReviewDate: new Date("2000-01-01T00:00:00Z"),
      nextReviewDate: new Date("2000-01-01T00:00:00Z"),
      plannedDate: null,
      status: "AWAITING",
      knowledgePoint: detail.knowledgePoint,
    },
  });
  process.stdout.write(schedule.id);
} finally {
  await client.$disconnect();
}
