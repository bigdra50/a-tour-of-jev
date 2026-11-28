// 要求の検査。どの要求に応えるかを、Policy と要求のヘッダーだけから決める純粋関数。
//
// ローカルの動作（H1）: /api だけを検査する。Host はループバック、Origin は Host と同じホスト。
// ホスト型（H2〜H4）: すべてのパスを検査する。Host は TOUR_PUBLIC_ORIGIN のホスト、Origin は無いか TOUR_PUBLIC_ORIGIN。
// WebSocket の接続は Origin が無くても断る。トークンは求めない（利用者の確認は前段の forward_auth が行う）。
// どちらの動作でも、/api への POST は本文が application/json でなければ 415 にする。

import type { Localized } from "../contract/lang.ts";
import type { PublicOrigin } from "./config.ts";

export type Policy = { readonly mode: "local" } | { readonly mode: "hosted"; readonly origin: PublicOrigin };

/** 検査に使う、要求のヘッダーと URL の一部。ヘッダーが無ければ null。 */
export interface RequestFacts {
  readonly method: string;
  readonly pathname: string;
  readonly host: string | null;
  /** 要求の URL のホスト。Host ヘッダーが無いときの、ローカルの動作の判断に使う。 */
  readonly urlHost: string;
  readonly origin: string | null;
  readonly contentType: string | null;
  readonly upgrade: string | null;
}

export type Verdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 403; readonly code: "forbidden"; readonly message: Localized }
  | { readonly ok: false; readonly status: 415; readonly code: "invalid_request"; readonly message: Localized };

const PASS: Verdict = { ok: true };
const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

const forbidden = (message: Localized): Verdict => ({ ok: false, status: 403, code: "forbidden", message });

const NOT_JSON: Verdict = {
  ok: false,
  status: 415,
  code: "invalid_request",
  message: { ja: "本文は application/json で送ってください", en: "Send the body as application/json" },
};

const FOREIGN_ORIGIN: Localized = { ja: "ほかのサイトからは呼べません", en: "Calls from other sites are not allowed" };

export const isApiPath = (pathname: string): boolean => pathname === "/api" || pathname.startsWith("/api/");

const hostnameOf = (host: string): string =>
  host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : (host.split(":")[0] ?? host);

// JSON 以外の POST はブラウザのプリフライト（事前確認）なしで送れてしまうので断る
const rejectsBody = ({ method, pathname, contentType }: RequestFacts): boolean =>
  isApiPath(pathname) && method === "POST" && !contentType?.includes("application/json");

function inspectLocal(facts: RequestFacts): Verdict {
  if (!isApiPath(facts.pathname)) return PASS;
  const host = facts.host ?? facts.urlHost;
  // Host を見るのは DNS リバインディング（外部のドメイン名を 127.0.0.1 に向ける手口）を防ぐため
  if (!LOCAL_HOSTNAMES.has(hostnameOf(host))) {
    return forbidden({
      ja: "この API は localhost からだけ呼べます",
      en: "This API can only be called from localhost",
    });
  }
  const { origin } = facts;
  if (origin !== null && (!URL.canParse(origin) || new URL(origin).host !== host)) return forbidden(FOREIGN_ORIGIN);
  return rejectsBody(facts) ? NOT_JSON : PASS;
}

function inspectHosted(origin: PublicOrigin, facts: RequestFacts): Verdict {
  if (facts.host?.toLowerCase() !== origin.host) {
    return forbidden({
      ja: `このサーバーは ${origin.host} 宛ての要求だけに応えます`,
      en: `This server only answers requests for ${origin.host}`,
    });
  }
  if (facts.origin !== null && facts.origin !== origin.origin) return forbidden(FOREIGN_ORIGIN);
  if (facts.origin === null && facts.upgrade?.toLowerCase() === "websocket") return forbidden(FOREIGN_ORIGIN);
  return rejectsBody(facts) ? NOT_JSON : PASS;
}

export function inspectRequest(policy: Policy, facts: RequestFacts): Verdict {
  return policy.mode === "local" ? inspectLocal(facts) : inspectHosted(policy.origin, facts);
}

export function factsOf(request: Request): RequestFacts {
  const url = new URL(request.url);
  const header = (name: string) => request.headers.get(name);
  return {
    method: request.method,
    pathname: url.pathname,
    host: header("host"),
    urlHost: url.host,
    origin: header("origin"),
    contentType: header("content-type"),
    upgrade: header("upgrade"),
  };
}
