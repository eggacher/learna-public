/** S24 原型关键色值与圆角固定，避免兼容层迁移时意外漂移。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { colors, radii } from "../theme/tokens.ts";

test("原型浅色关键 token", () => {
  assert.equal(colors.ink, "#1E2A44");
  assert.equal(colors.accent, "#FF6B4A");
  assert.equal(colors.background, "#F3F5F9");
  assert.equal(colors.card, "#FFFFFF");
  assert.deepEqual(radii, { large: 20, medium: 14, small: 10 });
});
