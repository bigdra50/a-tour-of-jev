// ホスト型の画面の配信。Bun の HTML の import（routes）は検査を挟めないので、
// 起動のときに画面をメモリへビルドし、検査を通った要求にだけ返す。

import { parseLang } from "../contract/lang.ts";
import { factsOf, inspectRequest, type Policy } from "./guard.ts";

export interface Page {
  readonly body: Blob | string;
  readonly type: string;
}

/** パス（"/" や "/chunk-xxxx.js"）から配信するファイル。 */
export type Pages = ReadonlyMap<string, Page>;

export function servePages(policy: Policy, pages: Pages): (request: Request) => Response {
  return (request) => {
    const verdict = inspectRequest(policy, factsOf(request));
    if (!verdict.ok) {
      const lang = parseLang(request.headers.get("accept-language"));
      return new Response(verdict.message[lang], {
        status: verdict.status,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    const page = pages.get(new URL(request.url).pathname);
    if (!page) return new Response("Not Found", { status: 404 });
    return new Response(page.body, { headers: { "content-type": page.type } });
  };
}

/** index.html と、そこから参照する JS と CSS をビルドする。参照は "/" から始まるパスになる。 */
export async function buildPages(entry: string, minify: boolean): Promise<Pages> {
  const result = await Bun.build({ entrypoints: [entry], target: "browser", minify, publicPath: "/" });
  if (!result.success) throw new Error(result.logs.map(String).join("\n"));
  return new Map(
    result.outputs.map((output) => {
      const name = output.path.replace(/^\.\//, "");
      return [name === "index.html" ? "/" : `/${name}`, { body: output, type: output.type }] as const;
    }),
  );
}
