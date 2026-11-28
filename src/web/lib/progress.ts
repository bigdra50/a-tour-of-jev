// 進捗をサーバーと同期する。進捗の正本はサーバーの集合で、ブラウザの保存領域には送れていない分だけを置く。
//
// - 画面を開いたら、保存領域に進捗があれば最初の GET の前に 1 回だけ POST で送り、送れたら消す
// - 課題に合格したら POST で送る。送れなければ保存領域に足し、次に開いたときに送る
// - 和集合なので、どの端末の進捗も、送り直しても失われない

import { ResultAsync } from "neverthrow";
import type { ApiErrorBody } from "../../contract/jev.ts";
import { type CompletedKeys, normalizeKeys, type ProgressBody, unionKeys } from "../../contract/progress.ts";

export interface ProgressTransport {
  readonly get: () => ResultAsync<readonly string[], string>;
  readonly post: (keys: readonly string[]) => ResultAsync<readonly string[], string>;
}

/** サーバーへまだ送っていない進捗。前の版がブラウザに保存した進捗も、同じ場所にある。 */
export interface PendingStore {
  readonly load: () => unknown;
  readonly save: (keys: CompletedKeys) => void;
  readonly clear: () => void;
}

export interface ProgressDeps {
  readonly transport: ProgressTransport;
  readonly pending: PendingStore;
  readonly known: ReadonlySet<string>;
}

/** 表示する集合と、サーバーと揃っているか。unsynced の completed には送れていない分も含む。 */
export type ProgressSync =
  | { readonly kind: "synced"; readonly completed: CompletedKeys }
  | { readonly kind: "unsynced"; readonly completed: CompletedKeys; readonly error: string };

/** 保存領域の値から、今の教材が知っているキーだけを取り出す。知らないキーを送ると POST 全体が 400 になるため。 */
export function pendingKeys(stored: unknown, known: ReadonlySet<string>): CompletedKeys {
  if (!Array.isArray(stored)) return normalizeKeys([]);
  return normalizeKeys(stored.filter((key): key is string => typeof key === "string" && known.has(key)));
}

export async function syncProgress({ transport, pending, known }: ProgressDeps): Promise<ProgressSync> {
  const local = pendingKeys(pending.load(), known);
  const sent = local.length > 0 ? await transport.post(local) : undefined;
  if (sent?.isOk()) pending.clear();
  const unsent = sent?.isOk() ? normalizeKeys([]) : local;

  const fetched = await transport.get();
  if (fetched.isErr()) return { kind: "unsynced", completed: unsent, error: fetched.error };
  const completed = unionKeys(fetched.value, unsent);
  return sent?.isErr() ? { kind: "unsynced", completed, error: sent.error } : { kind: "synced", completed };
}

export async function recordCompletion(deps: ProgressDeps, key: string): Promise<ProgressSync> {
  const sent = await deps.transport.post([key]);
  if (sent.isOk()) return { kind: "synced", completed: normalizeKeys(sent.value) };
  const unsent = unionKeys(pendingKeys(deps.pending.load(), deps.known), [key]);
  deps.pending.save(unsent);
  return { kind: "unsynced", completed: unsent, error: sent.error };
}

async function request(input: string, init?: RequestInit): Promise<readonly string[]> {
  const response = await fetch(input, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as ApiErrorBody | undefined;
    throw new Error(body?.error?.message ?? `${input}: HTTP ${response.status}`);
  }
  return ((await response.json()) as ProgressBody).completed;
}

const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const httpProgressTransport: ProgressTransport = {
  get: () => ResultAsync.fromPromise(request("/api/progress"), describeError),
  post: (keys) =>
    ResultAsync.fromPromise(
      request("/api/progress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ completed: keys } satisfies ProgressBody),
      }),
      describeError,
    ),
};
