/** 验证公开页、动态路由与短横线前缀的分区归属。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { navigationSection } from "../components/layout/navigation.ts";

test("公开页与首页使用 segments 区分", () => {
  assert.equal(navigationSection("/", false), null);
  assert.equal(navigationSection("/", true), "today");
  assert.equal(navigationSection("/account", false), null);
  assert.equal(navigationSection("/chat-camera", false), null);
});

test("详情及工具页属于对应分区", () => {
  for (const [path, section] of [
    ["/task/123", "today"], ["/material-confirm", "today"], ["/dictation/123", "today"],
    ["/chat-image-edit", "chat"], ["/tutor", "chat"], ["/photo-crop", "mistakes"],
    ["/mistake/123", "mistakes"], ["/review/123", "mistakes"], ["/report", "insights"],
    ["/profile", "profile"],
  ]) {
    assert.equal(navigationSection(path, false), section, path);
  }
});
