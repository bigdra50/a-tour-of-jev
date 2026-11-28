// 進捗の対象。完了のキーは、目次で数えるレッスン（「自由に試す」を除く）の ID。
// 課題の無いレッスンは、コードの実行が成功したら完了になる（App.tsx）。

import type { Lang } from "../../contract/lang.ts";
import type { ProgressSummary } from "../../contract/progress.ts";
import { LESSONS, PARTS } from "./index.ts";
import type { Lesson, LessonId } from "./types.ts";

export const PROGRESS_LESSONS: readonly Lesson[] = LESSONS.filter((lesson) => lesson.part !== "free");

export const PROGRESS_KEYS: ReadonlySet<string> = new Set(PROGRESS_LESSONS.map((lesson) => lesson.id));

export const isProgressKey = (id: string): id is LessonId => PROGRESS_KEYS.has(id);

/**
 * GET /api/progress/summary の応答を作る。
 * 事後条件: 項目は PROGRESS_LESSONS と同じ順に並び、項目の completed は completed.has(項目の id) と等しい。
 */
export function summarizeProgress(completed: ReadonlySet<string>, lang: Lang): ProgressSummary {
  return {
    id: "a-tour-of-jev",
    title: "A Tour of Jev",
    parts: PARTS.flatMap((part) => {
      const items = PROGRESS_LESSONS.filter((lesson) => lesson.part === part.id).map((lesson) => ({
        id: lesson.id,
        title: lesson.title[lang],
        completed: completed.has(lesson.id),
      }));
      return items.length > 0 ? [{ title: part.title[lang], items }] : [];
    }),
  };
}
