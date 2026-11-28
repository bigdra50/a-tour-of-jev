import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { normalizeKeys, unionKeys, validateProgressBody } from "../../src/contract/progress.ts";

const KNOWN = ["hello", "noul", "choice", "score", "types"] as const;
const known = new Set<string>(KNOWN);
const knownKeys = fc.array(fc.constantFrom(...KNOWN));

const isSortedUnique = (keys: readonly string[]) => keys.every((key, i) => i === 0 || (keys[i - 1] as string) < key);

describe("normalizeKeys と unionKeys", () => {
  test("結果は重複がなく、辞書順に並ぶ", () => {
    fc.assert(fc.property(fc.array(fc.string()), (keys) => isSortedUnique(normalizeKeys(keys))));
  });

  test("結果の要素の集合は、元の要素の集合と同じ", () => {
    fc.assert(
      fc.property(fc.array(fc.string()), (keys) => {
        expect(new Set(normalizeKeys(keys))).toEqual(new Set(keys));
      }),
    );
  });

  test("和集合は冪等で、可換で、結合的", () => {
    fc.assert(
      fc.property(fc.array(fc.string()), fc.array(fc.string()), fc.array(fc.string()), (a, b, c) => {
        expect(unionKeys(a, a)).toEqual(normalizeKeys(a));
        expect(unionKeys(a, b)).toEqual(unionKeys(b, a));
        expect(unionKeys(unionKeys(a, b), c)).toEqual(unionKeys(a, unionKeys(b, c)));
      }),
    );
  });
});

describe("validateProgressBody", () => {
  test("既知のキーだけの本文は、正規化したキーを返す", () => {
    fc.assert(
      fc.property(knownKeys, (keys) => {
        expect(validateProgressBody({ completed: keys }, known)).toEqual({ ok: true, value: normalizeKeys(keys) });
      }),
    );
  });

  test("知らないキーを 1 つでも含むと失敗する", () => {
    const unknownKey = fc.string().filter((key) => !known.has(key));
    fc.assert(
      fc.property(knownKeys, unknownKey, knownKeys, (before, key, after) => {
        expect(validateProgressBody({ completed: [...before, key, ...after] }, known).ok).toBe(false);
      }),
    );
  });

  test("空の配列は受け付ける", () => {
    expect(validateProgressBody({ completed: [] }, known)).toEqual({ ok: true, value: normalizeKeys([]) });
  });

  test.each([
    ["null", null],
    ["配列", ["hello"]],
    ["文字列", "hello"],
    ["completed が無い", {}],
    ["completed が配列でない", { completed: "hello" }],
    ["文字列でない要素", { completed: ["hello", 1] }],
    ["知らない項目", { completed: ["hello"], extra: true }],
  ])("形の違う本文（%s）は失敗する", (_, body) => {
    expect(validateProgressBody(body, known).ok).toBe(false);
  });

  test("問題は日本語と英語の両方で返す", () => {
    const result = validateProgressBody({ completed: ["nope"] }, known);
    expect(result).toEqual({
      ok: false,
      issues: [{ ja: 'completed[0]: "nope" というキーはありません', en: 'completed[0]: there is no key "nope"' }],
    });
  });
});
