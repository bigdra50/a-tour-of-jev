import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import fc from "fast-check";
import { parsePublicOrigin, parseServerConfig } from "../../src/server/config.ts";

const home = resolve("/home/learner");
const cwd = resolve("/work");
const config = (vars: Record<string, string | undefined>) => parseServerConfig({ vars, home, cwd });

// fc.domain() の TLD は英字だけなので、URL の解析で IPv4 と取り違えられない
const host = fc.domain();
const port = fc.integer({ min: 1, max: 65_535 });
const nonDefaultHttpsPort = port.filter((p) => p !== 443);

describe("parsePublicOrigin の定義域", () => {
  test("https://<ホスト> を受け付け、Host にはホストを、Origin にはそのままの値を使う", () => {
    fc.assert(
      fc.property(host, (h) => {
        const parsed = parsePublicOrigin(`https://${h}`);
        expect(parsed._unsafeUnwrap()).toMatchObject({ origin: `https://${h}`, host: h });
      }),
    );
  });

  test("https://<ホスト>:<ポート> を受け付け、Host にはポートを含める", () => {
    fc.assert(
      fc.property(host, nonDefaultHttpsPort, (h, p) => {
        const parsed = parsePublicOrigin(`https://${h}:${p}`);
        expect(parsed._unsafeUnwrap()).toMatchObject({ origin: `https://${h}:${p}`, host: `${h}:${p}` });
      }),
    );
  });

  test("https の既定のポート 443 は、ブラウザが送る形（ポートなし）に揃える", () => {
    expect(parsePublicOrigin("https://tour-jev.bigdra.com:443")._unsafeUnwrap()).toMatchObject({
      origin: "https://tour-jev.bigdra.com",
      host: "tour-jev.bigdra.com",
    });
  });

  test("ホスト名の大文字は小文字に揃える", () => {
    expect(parsePublicOrigin("https://Tour-Jev.Bigdra.com")._unsafeUnwrap()).toMatchObject({
      origin: "https://tour-jev.bigdra.com",
      host: "tour-jev.bigdra.com",
    });
  });

  test("http:// はループバックのホストに限って受け付ける", () => {
    fc.assert(
      fc.property(fc.constantFrom("localhost", "127.0.0.1", "[::1]"), port, (h, p) => {
        const value = p === 80 ? `http://${h}` : `http://${h}:${p}`;
        expect(parsePublicOrigin(value)._unsafeUnwrap()).toMatchObject({ origin: value });
      }),
    );
  });

  test("ループバックでないホストの http:// は受け付けない", () => {
    fc.assert(fc.property(host, (h) => parsePublicOrigin(`http://${h}`).isErr()));
  });

  test("パス、クエリ、フラグメント、末尾の / のどれかが付いた値は受け付けない", () => {
    const suffix = fc.constantFrom("/", "/path", "/a/b", "?q=1", "#top", "/?q", "/#top");
    fc.assert(fc.property(host, suffix, (h, s) => parsePublicOrigin(`https://${h}${s}`).isErr()));
  });

  test.each([
    ["空文字列", ""],
    ["スキームが無い", "tour-jev.bigdra.com"],
    ["https と http 以外のスキーム", "ftp://tour-jev.bigdra.com"],
    ["ユーザー情報", "https://user@tour-jev.bigdra.com"],
    ["ポート 0", "https://tour-jev.bigdra.com:0"],
    ["範囲外のポート", "https://tour-jev.bigdra.com:65536"],
    ["空のポート", "https://tour-jev.bigdra.com:"],
    ["前後の空白", " https://tour-jev.bigdra.com"],
    ["ホストが無い", "https://"],
  ])("%s の値は受け付けない", (_, value) => {
    expect(parsePublicOrigin(value).isErr()).toBe(true);
  });
});

describe("parseServerConfig", () => {
  test("TOUR_PUBLIC_ORIGIN が無ければローカルの動作で、127.0.0.1 の 8765 番で待ち受ける", () => {
    const parsed: unknown = config({})._unsafeUnwrap();
    expect(parsed).toEqual({
      mode: "local",
      hostname: "127.0.0.1",
      port: 8765,
      dataDir: join(home, ".local", "share", "a-tour-of-jev"),
    });
  });

  test("ローカルの動作では TOUR_BIND を使わない", () => {
    expect(config({ TOUR_BIND: "0.0.0.0" })._unsafeUnwrap()).toMatchObject({ mode: "local", hostname: "127.0.0.1" });
  });

  test("TOUR_PUBLIC_ORIGIN があればホスト型で、既定では 0.0.0.0 で待ち受ける", () => {
    const parsed = config({ TOUR_PUBLIC_ORIGIN: "https://tour-jev.bigdra.com" })._unsafeUnwrap();
    expect(parsed).toMatchObject({ mode: "hosted", hostname: "0.0.0.0", port: 8765 });
    expect(parsed.mode === "hosted" && parsed.origin.host).toBe("tour-jev.bigdra.com");
  });

  test("ホスト型では TOUR_BIND の値で待ち受ける", () => {
    const parsed = config({ TOUR_PUBLIC_ORIGIN: "http://localhost:18785", TOUR_BIND: "127.0.0.1" });
    expect(parsed._unsafeUnwrap()).toMatchObject({ mode: "hosted", hostname: "127.0.0.1" });
  });

  test("ポートは TOUR_PORT、PORT、8765 の順に決める", () => {
    fc.assert(
      fc.property(fc.option(port, { nil: undefined }), fc.option(port, { nil: undefined }), (tourPort, plainPort) => {
        const parsed = config({ TOUR_PORT: tourPort?.toString(), PORT: plainPort?.toString() })._unsafeUnwrap();
        expect(Number(parsed.port)).toBe(tourPort ?? plainPort ?? 8765);
      }),
    );
  });

  test.each([["0"], ["65536"], ["80a"], [""], ["-1"], ["1.5"], [" 80"]])("ポート %p は受け付けない", (value) => {
    expect(config({ TOUR_PORT: value }).isErr()).toBe(true);
    expect(config({ PORT: value }).isErr()).toBe(true);
  });

  test("TOUR_DATA_DIR があればそのフォルダーを使い、相対パスは作業フォルダーから解決する", () => {
    expect(config({ TOUR_DATA_DIR: "/data" })._unsafeUnwrap().dataDir).toBe(resolve(cwd, "/data"));
    expect(config({ TOUR_DATA_DIR: "progress" })._unsafeUnwrap().dataDir).toBe(join(cwd, "progress"));
  });

  test("TOUR_DATA_DIR が無ければ XDG_DATA_HOME の下を使う", () => {
    const xdg = resolve("/xdg/data");
    expect(config({ XDG_DATA_HOME: xdg })._unsafeUnwrap().dataDir).toBe(join(xdg, "a-tour-of-jev"));
  });

  test("XDG_DATA_HOME が絶対パスでなければ無視する（XDG Base Directory の決まり）", () => {
    expect(config({ XDG_DATA_HOME: "relative" })._unsafeUnwrap().dataDir).toBe(
      join(home, ".local", "share", "a-tour-of-jev"),
    );
  });

  test("空の TOUR_DATA_DIR と TOUR_BIND は受け付けない", () => {
    expect(config({ TOUR_DATA_DIR: "" }).isErr()).toBe(true);
    expect(config({ TOUR_PUBLIC_ORIGIN: "https://tour-jev.bigdra.com", TOUR_BIND: "" }).isErr()).toBe(true);
  });

  test("定義域の外の値が複数あれば、理由をすべて返す", () => {
    const errors = config({ TOUR_PUBLIC_ORIGIN: "https://x.example/", TOUR_PORT: "0" })._unsafeUnwrapErr();
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.en).join("\n")).toContain("TOUR_PUBLIC_ORIGIN");
    expect(errors.map((e) => e.en).join("\n")).toContain("TOUR_PORT");
  });
});
