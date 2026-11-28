import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { errAsync, okAsync } from "neverthrow";
import type { ApiErrorBody } from "../../src/contract/jev.ts";
import {
  type CompletedKeys,
  normalizeKeys,
  type ProgressBody,
  type ProgressSummary,
  unionKeys,
} from "../../src/contract/progress.ts";
import { type ApiDeps, createApi } from "../../src/server/api.ts";
import { parsePublicOrigin } from "../../src/server/config.ts";
import type { Policy } from "../../src/server/guard.ts";
import type { ProgressStore } from "../../src/server/progress-store.ts";
import { PROGRESS_KEYS, summarizeProgress } from "../../src/web/lessons/progress.ts";

const KNOWN = [...PROGRESS_KEYS];
const keys = fc.subarray(KNOWN);

/** ディスクを使わない ProgressStore。fail なら書き込みを失敗させる。 */
function memoryStore(initial: readonly string[] = [], fail = false): ProgressStore {
  let completed: CompletedKeys = normalizeKeys(initial);
  return {
    completed: () => completed,
    add: (added) => {
      if (fail) return errAsync(new Error("disk full"));
      completed = unionKeys(completed, added);
      return okAsync(completed);
    },
    clear: () => {
      completed = normalizeKeys([]);
      return okAsync(completed);
    },
  };
}

const hosted: Policy = { mode: "hosted", origin: parsePublicOrigin("http://localhost:18785")._unsafeUnwrap() };

function api(overrides: Partial<ApiDeps> = {}) {
  return createApi({
    credentials: { notes: [] },
    jev: {},
    llmModels: async () => [],
    policy: { mode: "local" },
    progress: memoryStore(),
    catalog: { keys: PROGRESS_KEYS, summarize: summarizeProgress },
    ...overrides,
  });
}

const BASE = "http://localhost:18785";
// new Request は Host を付けないので、サーバーが受け取る要求と同じように付ける
const HOST = { host: "localhost:18785" };
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${BASE}${path}`, { headers: { ...HOST, ...headers } });
const post = (body: unknown) =>
  new Request(`${BASE}/api/progress`, {
    method: "POST",
    headers: { ...HOST, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const del = () => new Request(`${BASE}/api/progress`, { method: "DELETE", headers: HOST });

type Handle = (request: Request) => Promise<Response | undefined>;
const send = async (handle: Handle, request: Request) => {
  const response = await handle(request);
  if (!response) throw new Error("API が応答しませんでした");
  return { status: response.status, body: (await response.json()) as unknown };
};
const completedOf = async (handle: Handle) =>
  ((await send(handle, get("/api/progress"))).body as ProgressBody).completed;

describe("GET /api/health", () => {
  test("H5: 検査を通った要求に 200 を返す", async () => {
    expect((await send(api(), get("/api/health"))).status).toBe(200);
    expect((await send(api({ policy: hosted }), get("/api/health"))).status).toBe(200);
  });

  test("ホスト型で Host が違えば 403", async () => {
    const response = await send(api({ policy: hosted }), get("/api/health", { host: "tour-jev.bigdra.com" }));
    expect(response.status).toBe(403);
  });
});

describe("/api/progress", () => {
  test("GET は保存されている集合を返す", async () => {
    const handle = api({ progress: memoryStore(["score", "hello"]) });
    expect(await send(handle, get("/api/progress"))).toEqual({ status: 200, body: { completed: ["hello", "score"] } });
  });

  test("P1, P5: POST の後の GET は、前の集合と送ったキーの和集合を、重複なく辞書順で返す", async () => {
    await fc.assert(
      fc.asyncProperty(keys, keys, async (before, sent) => {
        const handle = api({ progress: memoryStore(before) });
        const response = await send(handle, post({ completed: sent }));
        const expected = unionKeys(before, sent);
        expect(response).toEqual({ status: 200, body: { completed: expected } });
        expect(await completedOf(handle)).toEqual(expected);
      }),
    );
  });

  test("P2: 同じ POST を 2 回送っても、1 回と同じ結果になる", async () => {
    await fc.assert(
      fc.asyncProperty(keys, keys, async (before, sent) => {
        const once = api({ progress: memoryStore(before) });
        const twice = api({ progress: memoryStore(before) });
        await send(once, post({ completed: sent }));
        await send(twice, post({ completed: sent }));
        await send(twice, post({ completed: sent }));
        expect(await completedOf(twice)).toEqual(await completedOf(once));
      }),
    );
  });

  test("P3: 2 つの POST の結果は、送る順によらない", async () => {
    await fc.assert(
      fc.asyncProperty(keys, keys, keys, async (before, a, b) => {
        const ab = api({ progress: memoryStore(before) });
        const ba = api({ progress: memoryStore(before) });
        await send(ab, post({ completed: a }));
        await send(ab, post({ completed: b }));
        await send(ba, post({ completed: b }));
        await send(ba, post({ completed: a }));
        expect(await completedOf(ab)).toEqual(await completedOf(ba));
      }),
    );
  });

  test("P4: 知らないキーを 1 つでも含む POST は 400 で、保存は変わらない", async () => {
    const unknownKey = fc.string().filter((key) => !PROGRESS_KEYS.has(key));
    await fc.assert(
      fc.asyncProperty(keys, keys, unknownKey, async (before, sent, key) => {
        const handle = api({ progress: memoryStore(before) });
        const response = await send(handle, post({ completed: [...sent, key] }));
        expect(response.status).toBe(400);
        expect((response.body as ApiErrorBody).error.code).toBe("invalid_request");
        expect(await completedOf(handle)).toEqual(normalizeKeys(before));
      }),
    );
  });

  test.each([
    ["JSON でない", "{"],
    ["配列", '["hello"]'],
    ["completed が無い", "{}"],
    ["completed が文字列", '{"completed":"hello"}'],
    ["知らない項目", '{"completed":[],"extra":1}'],
  ])("P4: 形の違う本文（%s）の POST は 400 で、保存は変わらない", async (_, body) => {
    const handle = api({ progress: memoryStore(["hello"]) });
    expect((await send(handle, post(body))).status).toBe(400);
    expect(await completedOf(handle)).toEqual(normalizeKeys(["hello"]));
  });

  test("「自由に試す」は完了のキーではない", async () => {
    expect((await send(api(), post({ completed: ["playground"] }))).status).toBe(400);
  });

  test("保存に失敗したら 500", async () => {
    const response = await send(api({ progress: memoryStore([], true) }), post({ completed: ["hello"] }));
    expect(response.status).toBe(500);
  });

  test("DELETE は集合を空にする", async () => {
    const handle = api({ progress: memoryStore(["hello"]) });
    expect(await send(handle, del())).toEqual({ status: 200, body: { completed: [] } });
    expect(await completedOf(handle)).toEqual(normalizeKeys([]));
  });

  test("ホスト型でもローカルの動作でも同じ形で応える", async () => {
    for (const policy of [{ mode: "local" } as const, hosted]) {
      const handle = api({ policy, progress: memoryStore(["hello"]) });
      expect(await send(handle, get("/api/progress"))).toEqual({ status: 200, body: { completed: ["hello"] } });
    }
  });
});

describe("GET /api/progress/summary", () => {
  test("集合から計算した要約を、Accept-Language の言語で返す", async () => {
    const handle = api({ progress: memoryStore(["hello"]) });
    for (const lang of ["ja", "en"] as const) {
      const response = await send(handle, get("/api/progress/summary", { "accept-language": lang }));
      expect(response).toEqual({ status: 200, body: summarizeProgress(new Set(["hello"]), lang) });
    }
  });

  test("要約の最初の項目は「はじめの一歩」の最初のレッスン", async () => {
    const response = await send(api({ progress: memoryStore(["hello"]) }), get("/api/progress/summary"));
    const summary = response.body as ProgressSummary;
    expect(summary.parts[0]?.items[0]).toEqual({ id: "hello", title: "Hello Jev", completed: true });
  });
});
