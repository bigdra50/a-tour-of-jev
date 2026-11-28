import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { normalizeKeys, unionKeys } from "../../src/contract/progress.ts";
import { openProgressStore } from "../../src/server/progress-store.ts";

const KEYS = ["hello", "noul", "choice", "score", "types"] as const;
const keys = fc.array(fc.constantFrom(...KEYS)).map(normalizeKeys);

let dir = "";
let logged: string[] = [];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jev-progress-"));
  logged = [];
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const open = async (at = dir, now = () => 1_700_000_000_123) =>
  (await openProgressStore({ dir: at, now, log: (message) => logged.push(message.en) }))._unsafeUnwrap();

const fileOf = async (at = dir) => JSON.parse(await readFile(join(at, "progress.json"), "utf8"));

describe("openProgressStore", () => {
  test("progress.json が無ければ空の集合から始める", async () => {
    const store = await open();
    expect(store.completed()).toEqual(normalizeKeys([]));
    expect(logged).toEqual([]);
  });

  test("フォルダーが無ければ作る", async () => {
    const nested = join(dir, "a", "b");
    const store = await open(nested);
    await store.add(normalizeKeys(["hello"]));
    expect(await fileOf(nested)).toEqual({ version: 1, completed: ["hello"] });
  });

  test("P6: 開き直しても、前と同じ集合を返す", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(keys, { maxLength: 4 }), async (posts) => {
        const at = await mkdtemp(join(dir, "p6-"));
        const first = await open(at);
        for (const k of posts) (await first.add(k))._unsafeUnwrap();
        const reopened = await open(at);
        expect(reopened.completed()).toEqual(first.completed());
      }),
      { numRuns: 25 },
    );
  });

  test("保存の形は { version: 1, completed: [...] } で、completed は辞書順", async () => {
    const store = await open();
    await store.add(normalizeKeys(["score", "hello"]));
    expect(await fileOf()).toEqual({ version: 1, completed: ["hello", "score"] });
  });

  test("一時ファイルを残さない", async () => {
    const store = await open();
    await store.add(normalizeKeys(["hello"]));
    await store.clear();
    expect(await readdir(dir)).toEqual(["progress.json"]);
  });

  test.each([
    ["JSON でない", "{ not json"],
    ["version が違う", JSON.stringify({ version: 2, completed: [] })],
    ["completed が配列でない", JSON.stringify({ version: 1, completed: "hello" })],
    ["文字列でないキー", JSON.stringify({ version: 1, completed: [1] })],
  ])("読めない progress.json（%s）は broken-<UNIX 時刻> に名前を替え、記録して空から始める", async (_, text) => {
    await writeFile(join(dir, "progress.json"), text);
    const store = await open(dir, () => 1_700_000_000_999);
    expect(store.completed()).toEqual(normalizeKeys([]));
    expect(await readdir(dir)).toEqual(["progress.json.broken-1700000000"]);
    expect(await readFile(join(dir, "progress.json.broken-1700000000"), "utf8")).toBe(text);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("progress.json.broken-1700000000");
  });

  test("ファイルの中の重複と並びは揃えて読む", async () => {
    await writeFile(join(dir, "progress.json"), JSON.stringify({ version: 1, completed: ["score", "hello", "score"] }));
    expect((await open()).completed()).toEqual(normalizeKeys(["hello", "score"]));
  });
});

describe("add と clear", () => {
  test("P1: add の後の集合は、前の集合と加えたキーの和集合", async () => {
    await fc.assert(
      fc.asyncProperty(keys, keys, async (before, added) => {
        const at = await mkdtemp(join(dir, "p1-"));
        const store = await open(at);
        await store.add(before);
        const result = (await store.add(added))._unsafeUnwrap();
        expect(result).toEqual(unionKeys(before, added));
        expect(store.completed()).toEqual(result);
      }),
      { numRuns: 25 },
    );
  });

  test("同時に add しても、どの書き込みも失われない（書き込みは直列）", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(keys, { minLength: 2, maxLength: 6 }), async (posts) => {
        const at = await mkdtemp(join(dir, "serial-"));
        const store = await open(at);
        await Promise.all(posts.map((k) => store.add(k)));
        const expected = posts.reduce((acc, k) => unionKeys(acc, k), normalizeKeys([]));
        expect(store.completed()).toEqual(expected);
        expect((await fileOf(at)).completed).toEqual(expected);
      }),
      { numRuns: 15 },
    );
  });

  test("clear は空の集合を保存する", async () => {
    const store = await open();
    await store.add(normalizeKeys(["hello"]));
    expect((await store.clear())._unsafeUnwrap()).toEqual(normalizeKeys([]));
    expect(await fileOf()).toEqual({ version: 1, completed: [] });
    expect((await open()).completed()).toEqual(normalizeKeys([]));
  });

  test("書き込みに失敗したら Err を返し、集合は変えない", async () => {
    const store = await open();
    await store.add(normalizeKeys(["hello"]));
    await rm(dir, { recursive: true, force: true });
    await writeFile(dir, "フォルダーの代わりのファイル");
    const result = await store.add(normalizeKeys(["score"]));
    expect(result.isErr()).toBe(true);
    expect(store.completed()).toEqual(normalizeKeys(["hello"]));
    await rm(dir, { force: true });
  });
});
