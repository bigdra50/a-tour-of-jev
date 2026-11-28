// 進捗の保存。$TOUR_DATA_DIR/progress.json の 1 ファイルに { version: 1, completed: [...] } で置く。
//
// - 書き込みは同じフォルダーの一時ファイルに書いて fsync してから名前を替える。途中で止まっても progress.json は前の版か次の版
// - 同じプロセスの中の書き込みは直列にする。後の add は前の add の結果に和集合を取る
// - 書き込みに失敗したら、メモリの集合も変えない（次の起動で読む集合と食い違わないように）
// - 起動のときに読めなければ progress.json.broken-<UNIX 時刻（秒）> に名前を替え、記録して空の集合から始める
// - ファイルにある、今の教材が知らないキーは消さずに残す（レッスンを外した版から戻したときに失わないため）

import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { err, ok, Result, ResultAsync } from "neverthrow";
import type { Localized } from "../contract/lang.ts";
import { type CompletedKeys, EMPTY_KEYS, normalizeKeys, unionKeys } from "../contract/progress.ts";

export interface ProgressStore {
  readonly completed: () => CompletedKeys;
  /** 事後条件: Ok なら completed() は前の集合と keys の和集合で、ファイルにも書いてある。 */
  readonly add: (keys: CompletedKeys) => ResultAsync<CompletedKeys, Error>;
  readonly clear: () => ResultAsync<CompletedKeys, Error>;
}

export interface StoreOptions {
  readonly dir: string;
  /** ミリ秒の UNIX 時刻。壊れたファイルの名前に使う。 */
  readonly now: () => number;
  /** 壊れたファイルを退避したときの記録。 */
  readonly log: (message: Localized) => void;
}

const FILE_NAME = "progress.json";
const VERSION = 1;

const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));
const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

const parseJson = Result.fromThrowable(
  (text: string) => JSON.parse(text) as unknown,
  (): Localized => ({ ja: "JSON として読めません", en: "it is not valid JSON" }),
);

/** ファイルの中身を集合にする。形が違えば Err で理由を返す。 */
function parseFile(text: string): Result<CompletedKeys, Localized> {
  return parseJson(text).andThen((body) => {
    const file = body as { readonly version?: unknown; readonly completed?: unknown } | null;
    if (typeof file !== "object" || file === null || file.version !== VERSION) {
      return err({ ja: `version が ${VERSION} ではありません`, en: `its version is not ${VERSION}` });
    }
    const { completed } = file;
    if (!Array.isArray(completed) || !completed.every((key) => typeof key === "string")) {
      return err({ ja: "completed が文字列の配列ではありません", en: "completed is not an array of strings" });
    }
    return ok(normalizeKeys(completed));
  });
}

/** ファイルが無ければ undefined。ほかの理由で読めなければ例外のまま投げる。 */
async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

let tempCounter = 0;

async function writeAtomically(dir: string, keys: CompletedKeys): Promise<void> {
  const target = join(dir, FILE_NAME);
  tempCounter += 1;
  const temp = join(dir, `${FILE_NAME}.tmp-${process.pid}-${tempCounter}`);
  const text = `${JSON.stringify({ version: VERSION, completed: keys })}\n`;
  try {
    const handle = await open(temp, "w");
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function load({ dir, now, log }: StoreOptions): Promise<CompletedKeys> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, FILE_NAME);
  // 読めない理由が中身でなければ（権限など）、退避や上書きをする前に起動を止める
  const text = await readIfExists(path);
  if (text === undefined) return EMPTY_KEYS;
  const parsed = parseFile(text);
  if (parsed.isOk()) return parsed.value;
  const broken = `${path}.broken-${Math.floor(now() / 1000)}`;
  await rename(path, broken);
  log({
    ja: `${path} を読めないので（${parsed.error.ja}）、${broken} に名前を替えて空の進捗から始めます`,
    en: `Could not read ${path} (${parsed.error.en}), so it was renamed to ${broken} and progress starts empty`,
  });
  return EMPTY_KEYS;
}

export function openProgressStore(options: StoreOptions): ResultAsync<ProgressStore, Error> {
  return ResultAsync.fromPromise(load(options), toError).map((initial) => {
    let current = initial;
    // 書き込みの列。各書き込みは前の書き込みが終わってから、その時点の集合をもとに始める
    let queue: Promise<unknown> = Promise.resolve();

    const commit = (next: (previous: CompletedKeys) => CompletedKeys): ResultAsync<CompletedKeys, Error> => {
      const run = queue.then(async () => {
        const keys = next(current);
        await writeAtomically(options.dir, keys);
        current = keys;
        return keys;
      });
      queue = run.catch(() => undefined);
      return ResultAsync.fromPromise(run, toError);
    };

    return {
      completed: () => current,
      add: (keys) => commit((previous) => unionKeys(previous, keys)),
      clear: () => commit(() => EMPTY_KEYS),
    };
  });
}
