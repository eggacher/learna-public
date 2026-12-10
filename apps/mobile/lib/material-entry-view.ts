/**
 * 条目 payload ↔ 编辑视图（main/detail 两栏）的映射。
 * 确认页一级/二级共用：main 是词条/标题，detail 是释义/内容，随 kind 进出 payload。
 */
import type { MaterialEntryKind, MaterialEntryPayload } from "@learna/contracts";

export type EntryKind = MaterialEntryKind;
export type EntryData = MaterialEntryPayload["data"];

export const KIND_LABELS: Record<EntryKind, string> = {
  WORD: "词语",
  PHRASE: "短语",
  SENTENCE: "例句",
  POINT: "知识点",
  PASSAGE: "篇章",
};

/** 展示顺序固定：可听写的（词/短语/例句/知识点）在前，篇章殿后。 */
export const KIND_ORDER: EntryKind[] = ["WORD", "PHRASE", "SENTENCE", "POINT", "PASSAGE"];

/** payload → 编辑视图：包装成判别对象让 switch 窄化 data（与 material 服务 entry-text 同手法）。 */
export function entryToView(kind: EntryKind, data: EntryData): { main: string; detail: string } {
  const payload = { kind, data } as MaterialEntryPayload;
  switch (payload.kind) {
    case "WORD":
      return { main: payload.data.word, detail: payload.data.meaning };
    case "PHRASE":
      return { main: payload.data.phrase, detail: payload.data.meaning };
    case "SENTENCE":
      return { main: payload.data.sentence, detail: payload.data.translation };
    case "POINT":
      return { main: payload.data.heading, detail: payload.data.points.join("\n") };
    case "PASSAGE":
      return { main: payload.data.title, detail: payload.data.content };
  }
}

/** 编辑视图 → payload：知识点按行拆 points，其余直存；服务端负责最终校验。 */
export function viewToPayload(kind: EntryKind, main: string, detail: string): EntryData {
  switch (kind) {
    case "WORD":
      return { word: main, meaning: detail } as never;
    case "PHRASE":
      return { phrase: main, meaning: detail } as never;
    case "SENTENCE":
      return { sentence: main, translation: detail } as never;
    case "POINT":
      return { heading: main, points: detail.split("\n").filter((line) => line.trim() !== "") } as never;
    case "PASSAGE":
      return { title: main, content: detail } as never;
  }
}
