// 進捗の API の契約。進捗は「完了のキー」の集合で、この教材のキーは数えるレッスンの ID。
// ブラウザ・サーバー・テストがこの型と関数を参照する。
//
// 性質（K は既知のキーの集合、S は保存されている集合）:
// - GET /api/progress は { completed: S } を返す。S は重複がなく、辞書順（UTF-16 のコード単位の順）に並ぶ
// - POST /api/progress { completed: A } は、A ⊆ K なら S := S ∪ A として { completed: S } を返す
// - A ⊄ K、または本文がこの形でないなら 400 で、S は変わらない
// - DELETE /api/progress は S := ∅ として { completed: [] } を返す

import type { Localized } from "./lang.ts";
import type { Validation } from "./validate.ts";

/** 重複がなく、辞書順に並んだキーの列。union と normalize だけが作る。 */
export type CompletedKeys = readonly string[] & { readonly __brand: "CompletedKeys" };

export const EMPTY_KEYS = [] as unknown as CompletedKeys;

/** 任意のキーの列を、重複のない辞書順の列にする。 */
export function normalizeKeys(keys: Iterable<string>): CompletedKeys {
  return [...new Set(keys)].sort() as unknown as CompletedKeys;
}

export const unionKeys = (a: Iterable<string>, b: Iterable<string>): CompletedKeys => normalizeKeys([...a, ...b]);

/** GET / POST / DELETE /api/progress の応答と、POST の本文。 */
export interface ProgressBody {
  readonly completed: readonly string[];
}

export interface ProgressItem {
  readonly id: string;
  readonly title: string;
  readonly completed: boolean;
}

export interface ProgressPart {
  readonly title: string;
  /** 1 つ以上。項目の無い部は parts に入れない。 */
  readonly items: readonly ProgressItem[];
}

/** GET /api/progress/summary の応答。parts と items は目次の順に並ぶ。 */
export interface ProgressSummary {
  readonly id: string;
  readonly title: string;
  readonly parts: readonly ProgressPart[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * POST /api/progress の本文を検査する。
 * 事後条件: ok なら value は本文の completed を normalizeKeys したもので、すべて known に含まれる。
 */
export function validateProgressBody(body: unknown, known: ReadonlySet<string>): Validation<CompletedKeys> {
  if (!isObject(body)) {
    return {
      ok: false,
      issues: [
        { ja: "本文は { completed: [...] } の形にしてください", en: "The body must look like { completed: [...] }" },
      ],
    };
  }
  const extra = Object.keys(body).filter((key) => key !== "completed");
  const issues: Localized[] = extra.map((key) => ({
    ja: `${key}: 知らない項目です。本文に置けるのは completed だけです`,
    en: `${key}: unknown field. The body can only have completed`,
  }));
  const { completed } = body;
  if (!Array.isArray(completed)) {
    issues.push({ ja: "completed: キーの配列にしてください", en: "completed: must be an array of keys" });
    return { ok: false, issues };
  }
  completed.forEach((key: unknown, index) => {
    if (typeof key !== "string") {
      issues.push({ ja: `completed[${index}]: 文字列にしてください`, en: `completed[${index}]: must be a string` });
    } else if (!known.has(key)) {
      const shown = JSON.stringify(key);
      issues.push({
        ja: `completed[${index}]: ${shown} というキーはありません`,
        en: `completed[${index}]: there is no key ${shown}`,
      });
    }
  });
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: normalizeKeys(completed as string[]) };
}
