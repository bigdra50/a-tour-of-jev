import { describe, expect, test } from "bun:test";
import { parsePublicOrigin } from "../../src/server/config.ts";
import type { Policy } from "../../src/server/guard.ts";
import { servePages } from "../../src/server/pages.ts";

const hosted: Policy = { mode: "hosted", origin: parsePublicOrigin("https://tour-jev.bigdra.com")._unsafeUnwrap() };
const pages = new Map([
  ["/", { body: "<!doctype html>", type: "text/html;charset=utf-8" }],
  ["/runner-worker.js", { body: "self.onmessage = () => {}", type: "text/javascript;charset=utf-8" }],
]);
const serve = servePages(hosted, pages);
const request = (path: string, headers: Record<string, string>) =>
  new Request(`https://tour-jev.bigdra.com${path}`, { headers });

describe("servePages（ホスト型の画面の配信）", () => {
  test("Host が一致すれば、パスに合うファイルを返す", async () => {
    const response = serve(request("/", { host: "tour-jev.bigdra.com" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html;charset=utf-8");
    expect(await response.text()).toBe("<!doctype html>");
  });

  test("H2: Host が違えば、ファイルがあっても 403", () => {
    for (const path of ["/", "/runner-worker.js", "/nope"]) {
      expect(serve(request(path, { host: "evil.example" })).status).toBe(403);
    }
  });

  test("H3: Origin が違えば 403", () => {
    expect(serve(request("/", { host: "tour-jev.bigdra.com", origin: "https://evil.example" })).status).toBe(403);
  });

  test("無いパスは 404", () => {
    expect(serve(request("/nope", { host: "tour-jev.bigdra.com" })).status).toBe(404);
  });

  test("断る理由は Accept-Language の言語で返す", async () => {
    const response = serve(request("/", { host: "evil.example", "accept-language": "ja" }));
    expect(await response.text()).toBe("このサーバーは tour-jev.bigdra.com 宛ての要求だけに応えます");
  });
});
