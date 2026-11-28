import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { LANGS } from "../../src/contract/lang.ts";
import { LESSONS, PARTS } from "../../src/web/lessons/index.ts";
import { PROGRESS_KEYS, summarizeProgress } from "../../src/web/lessons/progress.ts";

const counted = LESSONS.filter((lesson) => lesson.part !== "free");
const someKeys = fc.subarray([...PROGRESS_KEYS]);

describe("完了のキー", () => {
  test("キーは「自由に試す」を除くレッスンの ID", () => {
    expect([...PROGRESS_KEYS]).toEqual(counted.map((lesson) => lesson.id));
    expect(PROGRESS_KEYS.has("playground")).toBe(false);
  });
});

describe("summarizeProgress", () => {
  test("P7: 項目が完了になるのは、その ID が集合にあるときだけ", () => {
    fc.assert(
      fc.property(someKeys, fc.constantFrom(...LANGS), (keys, lang) => {
        const completed = new Set(keys);
        const items = summarizeProgress(completed, lang).parts.flatMap((part) => part.items);
        for (const item of items) expect(item.completed).toBe(completed.has(item.id));
      }),
    );
  });

  test("P8: 部と項目は目次の順に並び、「自由に試す」は含めない", () => {
    for (const lang of LANGS) {
      const summary = summarizeProgress(new Set(), lang);
      expect(summary.parts.map((part) => part.title)).toEqual(
        PARTS.filter((part) => part.id !== "free").map((part) => part.title[lang]),
      );
      expect(summary.parts.flatMap((part) => part.items.map((item) => item.id))).toEqual(
        counted.map((lesson) => lesson.id),
      );
      expect(summary.parts.flatMap((part) => part.items.map((item) => item.title))).toEqual(
        counted.map((lesson) => lesson.title[lang]),
      );
      for (const part of summary.parts) expect(part.items.length).toBeGreaterThan(0);
    }
  });

  test("ツアーの ID と題を返す", () => {
    expect(summarizeProgress(new Set(), "ja")).toMatchObject({ id: "a-tour-of-jev", title: "A Tour of Jev" });
  });

  test("集合にある知らないキーは、どの項目にも影響しない", () => {
    const summary = summarizeProgress(new Set(["playground", "removed-lesson"]), "en");
    expect(summary.parts.flatMap((part) => part.items).every((item) => !item.completed)).toBe(true);
  });
});
