import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { errAsync, okAsync } from "neverthrow";
import { type CompletedKeys, normalizeKeys, unionKeys } from "../../src/contract/progress.ts";
import {
  type PendingStore,
  type ProgressTransport,
  pendingKeys,
  recordCompletion,
  syncProgress,
} from "../../src/web/lib/progress.ts";

const KNOWN = ["hello", "noul", "choice", "score"] as const;
const known = new Set<string>(KNOWN);
const keys = fc.subarray([...KNOWN]).map(normalizeKeys);

/** サーバーの集合を持つ偽の API。fail に挙げた要求は失敗させる。 */
function fakeServer(initial: readonly string[], fail: ReadonlyArray<"get" | "post"> = []) {
  let completed: CompletedKeys = normalizeKeys(initial);
  const calls: Array<{ readonly method: "get" | "post"; readonly body?: readonly string[] }> = [];
  const transport: ProgressTransport = {
    get: () => {
      calls.push({ method: "get" });
      return fail.includes("get") ? errAsync("offline") : okAsync(completed);
    },
    post: (body) => {
      calls.push({ method: "post", body });
      if (fail.includes("post")) return errAsync("offline");
      completed = unionKeys(completed, body);
      return okAsync(completed);
    },
  };
  return { transport, calls, completed: () => completed };
}

function fakePending(initial: unknown): PendingStore & { readonly value: () => unknown } {
  let value = initial;
  return {
    load: () => value,
    save: (next) => {
      value = [...next];
    },
    clear: () => {
      value = undefined;
    },
    value: () => value,
  };
}

describe("pendingKeys", () => {
  test("保存領域の値から、既知のキーだけを取り出す", () => {
    expect(pendingKeys(["score", "playground", 1, "hello", "score"], known)).toEqual(normalizeKeys(["hello", "score"]));
  });

  test.each([[undefined], [null], ["hello"], [{ hello: true }]])("配列でない値（%p）は空にする", (value) => {
    expect(pendingKeys(value, known)).toEqual(normalizeKeys([]));
  });
});

describe("syncProgress（画面を開いたとき）", () => {
  test("ブラウザの進捗があれば、最初の GET の前に 1 回だけ POST で送り、送れたら消す", async () => {
    await fc.assert(
      fc.asyncProperty(
        keys.filter((k) => k.length > 0),
        keys,
        async (local, remote) => {
          const server = fakeServer(remote);
          const pending = fakePending([...local]);
          const result = await syncProgress({ transport: server.transport, pending, known });
          expect(server.calls).toEqual([{ method: "post", body: local }, { method: "get" }]);
          expect(pending.value()).toBeUndefined();
          expect(result).toEqual({ kind: "synced", completed: unionKeys(local, remote) });
        },
      ),
    );
  });

  test("ブラウザの進捗が無ければ POST せずに GET だけする", async () => {
    await fc.assert(
      fc.asyncProperty(keys, fc.constantFrom(undefined, [], ["playground"]), async (remote, stored) => {
        const server = fakeServer(remote);
        const result = await syncProgress({ transport: server.transport, pending: fakePending(stored), known });
        expect(server.calls).toEqual([{ method: "get" }]);
        expect(result).toEqual({ kind: "synced", completed: remote });
      }),
    );
  });

  test("POST に失敗したら、ブラウザの進捗を消さずに残す", async () => {
    const server = fakeServer(["noul"], ["post"]);
    const pending = fakePending(["hello"]);
    const result = await syncProgress({ transport: server.transport, pending, known });
    expect(pending.value()).toEqual(["hello"]);
    expect(result).toMatchObject({ kind: "unsynced", completed: normalizeKeys(["hello", "noul"]) });
  });

  test("サーバーにつながらなければ、ブラウザの進捗だけで表示する", async () => {
    const server = fakeServer([], ["get", "post"]);
    const result = await syncProgress({ transport: server.transport, pending: fakePending(["hello"]), known });
    expect(result).toEqual({ kind: "unsynced", completed: normalizeKeys(["hello"]), error: "offline" });
  });
});

describe("recordCompletion（課題に合格したとき）", () => {
  test("合格したキーを POST で送り、サーバーの集合を返す", async () => {
    const server = fakeServer(["hello"]);
    const result = await recordCompletion(
      { transport: server.transport, pending: fakePending(undefined), known },
      "noul",
    );
    expect(server.calls).toEqual([{ method: "post", body: ["noul"] }]);
    expect(result).toEqual({ kind: "synced", completed: normalizeKeys(["hello", "noul"]) });
  });

  test("送れなければブラウザに残し、次に開いたときに送る", async () => {
    const pending = fakePending(["hello"]);
    const offline = fakeServer([], ["post"]);
    const result = await recordCompletion({ transport: offline.transport, pending, known }, "noul");
    expect(result).toMatchObject({ kind: "unsynced", completed: normalizeKeys(["hello", "noul"]) });
    expect(pending.value()).toEqual(["hello", "noul"]);

    const online = fakeServer([]);
    await syncProgress({ transport: online.transport, pending, known });
    expect(online.completed()).toEqual(normalizeKeys(["hello", "noul"]));
  });
});
