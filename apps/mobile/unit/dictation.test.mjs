/** S26 听写规则与中文播报/打乱顺序单测。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDictationQueue,
  hasChineseDictationWords,
  isChineseEntry,
  planDictationSpeech,
  shuffled,
} from "../lib/dictation-rules.ts";

const CN_WORDS = [
  { entryId: "c1", word: "蜻蜓", meaning: "" },
  { entryId: "c2", word: "蝴蝶", meaning: "" },
  { entryId: "c3", word: "蚂蚱", meaning: "" },
  { entryId: "c4", word: "榆树", meaning: "" },
];

test("打乱顺序只打乱本次勾选的词，不动原数组且不混入未勾选词", () => {
  const original = [...CN_WORDS];
  const selected = [true, false, true, true];
  const queue = buildDictationQueue(CN_WORDS, selected, "random", () => 0);

  assert.deepEqual(CN_WORDS, original);
  assert.equal(queue.length, 3);
  assert.deepEqual(
    queue.map((item) => item.entryId).sort(),
    ["c1", "c3", "c4"],
  );
  // 确定性 random=() => 0 时会把最后一个元素换到最前，验证确实打乱而非原序
  assert.deepEqual(
    queue.map((item) => item.entryId),
    ["c3", "c4", "c1"],
  );
});

test("按顺序听写只取本次勾选的词并保持原序", () => {
  const queue = buildDictationQueue(CN_WORDS, [false, true, false, true], "sequence");
  assert.deepEqual(
    queue.map((item) => item.entryId),
    ["c2", "c4"],
  );
});

test("shuffled 保留原数组不变且元素集合完全一致", () => {
  const items = ["a", "b", "c", "d"];
  const out = shuffled(items, () => 0.25);
  assert.deepEqual(items, ["a", "b", "c", "d"]);
  assert.deepEqual([...out].sort(), [...items].sort());
});

test("中文听写每个词念两遍且使用 zh-CN，第二遍放慢（即使释义为空或选仅英文）", () => {
  assert.equal(isChineseEntry({ word: "蜻蜓" }), true);
  assert.equal(isChineseEntry({ word: "apple" }), false);
  assert.equal(hasChineseDictationWords(CN_WORDS), true);
  assert.equal(hasChineseDictationWords([{ word: "apple" }]), false);

  for (const mode of ["both", "chinese", "english"]) {
    const steps = planDictationSpeech({ word: "蜻蜓", meaning: "" }, mode);
    assert.equal(steps.length, 2);
    assert.equal(steps[0].text, "蜻蜓");
    assert.equal(steps[1].text, "蜻蜓");
    assert.equal(steps[0].options.language, "zh-CN");
    assert.equal(steps[1].options.language, "zh-CN");
    // 第二遍必须更慢，否则两遍听起来没有区别
    assert.ok(steps[1].options.rate < steps[0].options.rate);
  }
});

test("英文单词与句子保持原有 S14 播报规划", () => {
  const wordSteps = planDictationSpeech({ word: "apple", meaning: "苹果" }, "both");
  assert.equal(wordSteps.length, 2);
  assert.equal(wordSteps[0].options.language, "en-US");
  assert.equal(wordSteps[1].options.language, "zh-CN");

  const sentenceSteps = planDictationSpeech({ word: "I like apples.", meaning: "我喜欢苹果。", kind: "SENTENCE" }, "english");
  assert.equal(sentenceSteps.length, 2);
  assert.equal(sentenceSteps[0].options.language, "en-US");
  assert.equal(sentenceSteps[1].options.language, "en-US");
});
