/** 窗口分档边界：手机横屏不误判平板，平板竖屏不误判横向分栏。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyFormFactor } from "../theme/form-factor.ts";

test("手机、平板横竖屏与断点边界", () => {
  const cases = [
    [390, 844, "compact"],
    [844, 390, "compact"],
    [599, 1000, "compact"],
    [600, 1000, "medium"],
    [686, 1097, "medium"],
    [999, 600, "medium"],
    [1000, 600, "expanded"],
    [1097, 686, "expanded"],
    [1280, 800, "expanded"],
  ];
  for (const [width, height, expected] of cases) {
    assert.equal(classifyFormFactor(width, height), expected, `${width}×${height}`);
  }
});
