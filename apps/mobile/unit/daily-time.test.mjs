/** 学情回执时间换算：上海时间展示与「HH:MM → ISO」互转，跨时区不能挪日。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isoFromMinute,
  minuteFromClock,
  shanghaiClock,
  shanghaiMinuteOf,
} from "../components/insight/daily-time.ts";

test("ISO 按上海时间展示，UTC 深夜不挪到前一天", () => {
  // 上海 2026-12-09 18:30 = UTC 10:30
  assert.equal(shanghaiClock("2026-12-09T10:30:00.000Z"), "18:30");
  // 上海 2026-12-10 00:10 = UTC 前一天 16:10
  assert.equal(shanghaiClock("2026-12-09T16:10:00.000Z"), "00:10");
  assert.equal(shanghaiMinuteOf("2026-12-09T10:30:00.000Z"), 18 * 60 + 30);
});

test("HH:MM 解析：合法、越界与格式错误分开", () => {
  assert.equal(minuteFromClock("18:30"), 18 * 60 + 30);
  assert.equal(minuteFromClock("0:05"), 5);
  assert.equal(minuteFromClock(" 07:00 "), 7 * 60);
  assert.equal(minuteFromClock("24:00"), null);
  assert.equal(minuteFromClock("12:60"), null);
  assert.equal(minuteFromClock("7.30"), null);
  assert.equal(minuteFromClock(""), null);
});

test("分钟数转回 ISO 再展示能回到原值", () => {
  const date = "2026-12-09";
  for (const minute of [0, 5 * 60 + 30, 18 * 60 + 42, 23 * 60 + 59]) {
    const iso = isoFromMinute(date, minute);
    assert.equal(shanghaiMinuteOf(iso), minute, `${date} ${minute}`);
  }
});
