import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { parsePublicOrigin } from "../../src/server/config.ts";
import { inspectRequest, type Policy, type RequestFacts } from "../../src/server/guard.ts";

const origin = parsePublicOrigin("https://tour-jev.bigdra.com")._unsafeUnwrap();
const hosted: Policy = { mode: "hosted", origin };
const local: Policy = { mode: "local" };

const facts = (overrides: Partial<RequestFacts> = {}): RequestFacts => ({
  method: "GET",
  pathname: "/api/health",
  host: "tour-jev.bigdra.com",
  urlHost: "tour-jev.bigdra.com",
  origin: null,
  contentType: null,
  upgrade: null,
  ...overrides,
});

const path = fc.constantFrom("/", "/runner-worker.js", "/chunk-abc.js", "/api/health", "/api/progress", "/api/nope");
const method = fc.constantFrom("GET", "POST", "DELETE", "HEAD", "OPTIONS");
const otherHost = fc
  .oneof(fc.domain(), fc.constantFrom("localhost", "localhost:8785", "127.0.0.1:8785", "tour-jev.bigdra.com:8785"))
  .filter((h) => h !== origin.host);

describe("ホスト型の検査", () => {
  test("H2: Host が TOUR_PUBLIC_ORIGIN のホストと違う要求は、どのパスでも 403", () => {
    fc.assert(
      fc.property(path, method, otherHost, (pathname, m, host) => {
        expect(inspectRequest(hosted, facts({ pathname, method: m, host }))).toMatchObject({ ok: false, status: 403 });
      }),
    );
  });

  test("H2: Host が無い要求も 403", () => {
    expect(inspectRequest(hosted, facts({ host: null }))).toMatchObject({ ok: false, status: 403 });
  });

  test("H2: Host の大文字と小文字は区別しない", () => {
    expect(inspectRequest(hosted, facts({ host: "Tour-Jev.Bigdra.com" })).ok).toBe(true);
  });

  test("H3: Origin があって TOUR_PUBLIC_ORIGIN と違う要求は 403", () => {
    const otherOrigin = fc
      .oneof(
        fc.domain().map((d) => `https://${d}`),
        fc.constantFrom("null", "http://tour-jev.bigdra.com", "https://tour-jev.bigdra.com:8443"),
      )
      .filter((o) => o !== origin.origin);
    fc.assert(
      fc.property(path, otherOrigin, (pathname, o) => {
        expect(inspectRequest(hosted, facts({ pathname, origin: o }))).toMatchObject({ ok: false, status: 403 });
      }),
    );
  });

  test("H3: WebSocket の接続は Origin が無ければ 403、一致すれば通す", () => {
    expect(inspectRequest(hosted, facts({ upgrade: "websocket" }))).toMatchObject({ ok: false, status: 403 });
    expect(inspectRequest(hosted, facts({ upgrade: "WebSocket", origin: origin.origin })).ok).toBe(true);
  });

  test("H4: Host が一致して Origin が無いか一致すれば、トークンなしで通す", () => {
    fc.assert(
      fc.property(path, fc.constantFrom(null, origin.origin), (pathname, o) => {
        expect(inspectRequest(hosted, facts({ pathname, origin: o })).ok).toBe(true);
      }),
    );
  });

  test("/api への POST は、本文が JSON でなければ 415", () => {
    const post = facts({ method: "POST", pathname: "/api/progress", origin: origin.origin });
    expect(inspectRequest(hosted, { ...post, contentType: "text/plain" })).toMatchObject({ ok: false, status: 415 });
    expect(inspectRequest(hosted, { ...post, contentType: "application/json" }).ok).toBe(true);
  });
});

describe("H1: ローカルの動作の検査（今までと同じ）", () => {
  const api = (overrides: Partial<RequestFacts>) =>
    facts({ host: "localhost:8765", urlHost: "localhost:8765", ...overrides });

  test("/api 以外は検査しない", () => {
    expect(inspectRequest(local, api({ pathname: "/", host: "evil.example" })).ok).toBe(true);
  });

  test("ループバックのホストへの /api は通す", () => {
    for (const host of ["localhost:8765", "127.0.0.1:8765", "[::1]:8765"]) {
      expect(inspectRequest(local, api({ host, origin: `http://${host}` })).ok).toBe(true);
    }
  });

  test("Host がループバックでなければ 403", () => {
    expect(inspectRequest(local, api({ host: "evil.example:8765" }))).toMatchObject({ ok: false, status: 403 });
  });

  test("Host が無ければ URL のホストで判断する", () => {
    expect(inspectRequest(local, api({ host: null })).ok).toBe(true);
  });

  test("Origin のホストが Host と違えば 403", () => {
    expect(inspectRequest(local, api({ origin: "https://evil.example" }))).toMatchObject({ ok: false, status: 403 });
    expect(inspectRequest(local, api({ origin: "not a url" }))).toMatchObject({ ok: false, status: 403 });
  });

  test("POST の本文が JSON でなければ 415", () => {
    expect(inspectRequest(local, api({ method: "POST", contentType: "text/plain" }))).toMatchObject({
      ok: false,
      status: 415,
    });
  });
});
