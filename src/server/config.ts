// サーバーの設定。環境変数を、起動の時点で ServerConfig へ変換する。
// 定義域の外の値があれば Err で理由をすべて返し、main.ts はそれを表示して終了する。
//
// 変数:
// - TOUR_PUBLIC_ORIGIN: 設定するとホスト型。定義域は parsePublicOrigin を参照
// - TOUR_BIND: ホスト型で待ち受けるアドレス。既定は 0.0.0.0。ローカルの動作では使わず、常に 127.0.0.1
// - TOUR_PORT、PORT: 待ち受けるポート（1〜65535 の 10 進数）。TOUR_PORT、PORT、8765 の順に決める
// - TOUR_DATA_DIR: 進捗を置くフォルダー。既定は $XDG_DATA_HOME/a-tour-of-jev（XDG_DATA_HOME が無いか相対パスなら ~/.local/share）

import { isAbsolute, join, resolve } from "node:path";
import { err, ok, type Result } from "neverthrow";
import type { Localized } from "../contract/lang.ts";

/** TOUR_PUBLIC_ORIGIN を解析した値。origin は Origin の、host は Host の比較に使う。 */
export interface PublicOrigin {
  /** スキーム、小文字のホスト、既定でないポート。例: "https://tour-jev.bigdra.com" */
  readonly origin: string;
  /** 小文字のホストと、既定でないポート。例: "tour-jev.bigdra.com"、"localhost:18785" */
  readonly host: string;
  readonly __brand: "PublicOrigin";
}

/** 1〜65535 の整数。 */
export type Port = number & { readonly __brand: "Port" };

export type ServerConfig =
  | { readonly mode: "local"; readonly hostname: "127.0.0.1"; readonly port: Port; readonly dataDir: string }
  | {
      readonly mode: "hosted";
      readonly origin: PublicOrigin;
      readonly hostname: string;
      readonly port: Port;
      readonly dataDir: string;
    };

export interface ConfigInput {
  readonly vars: Readonly<Record<string, string | undefined>>;
  /** ホームフォルダー。TOUR_DATA_DIR の既定に使う。 */
  readonly home: string;
  /** 相対パスの TOUR_DATA_DIR を解決するフォルダー。 */
  readonly cwd: string;
}

const DEFAULT_PORT = 8765 as Port;
const DEFAULT_BIND = "0.0.0.0";
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);
const DATA_DIR_NAME = "a-tour-of-jev";

// スキームの後ろは authority だけを許す。"/" "?" "#" はパス、クエリ、フラグメント、"@" はユーザー情報の始まり
const ORIGIN_SHAPE = /^(https?):\/\/[^/?#@\s]+$/;

function originError(raw: string): Localized {
  const shown = JSON.stringify(raw);
  return {
    ja: `TOUR_PUBLIC_ORIGIN: ${shown} は使えません。https://<ホスト> か https://<ホスト>:<ポート> の形にしてください（http:// は localhost、127.0.0.1、[::1] に限る）。パス、クエリ、末尾の / は付けません`,
    en: `TOUR_PUBLIC_ORIGIN: ${shown} cannot be used. Use https://<host> or https://<host>:<port> (http:// only for localhost, 127.0.0.1, or [::1]), with no path, query, or trailing /`,
  };
}

export function parsePublicOrigin(raw: string): Result<PublicOrigin, Localized> {
  const shape = ORIGIN_SHAPE.exec(raw);
  if (!shape || !URL.canParse(raw)) return err(originError(raw));
  const url = new URL(raw);
  // URL はポート 0 と空のポート（"host:"）を受け付けてしまうので、ここで断る
  if (url.port === "0" || raw.endsWith(":")) return err(originError(raw));
  if (shape[1] === "http" && !LOOPBACK_HOSTNAMES.has(url.hostname)) return err(originError(raw));
  return ok({ origin: url.origin, host: url.host } as PublicOrigin);
}

function parsePort(name: string, raw: string): Result<Port, Localized> {
  const value = /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN;
  if (value >= 1 && value <= 65_535) return ok(value as Port);
  const shown = JSON.stringify(raw);
  return err({
    ja: `${name}: ${shown} は使えません。1〜65535 の整数にしてください`,
    en: `${name}: ${shown} cannot be used. Use an integer from 1 to 65535`,
  });
}

function nonEmpty(name: string, raw: string): Result<string, Localized> {
  if (raw !== "" && !/\s/.test(raw)) return ok(raw);
  const shown = JSON.stringify(raw);
  return err({
    ja: `${name}: ${shown} は使えません。空白を含まない、空でない値にしてください`,
    en: `${name}: ${shown} cannot be used. Use a non-empty value without spaces`,
  });
}

function defaultDataDir(vars: ConfigInput["vars"], home: string): string {
  const xdg = vars.XDG_DATA_HOME;
  const base = xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "share");
  return join(base, DATA_DIR_NAME);
}

export function parseServerConfig({ vars, home, cwd }: ConfigInput): Result<ServerConfig, readonly Localized[]> {
  const { TOUR_PUBLIC_ORIGIN, TOUR_BIND, TOUR_PORT, PORT, TOUR_DATA_DIR } = vars;

  const origin = TOUR_PUBLIC_ORIGIN === undefined ? ok(undefined) : parsePublicOrigin(TOUR_PUBLIC_ORIGIN);
  const port =
    TOUR_PORT !== undefined
      ? parsePort("TOUR_PORT", TOUR_PORT)
      : PORT !== undefined
        ? parsePort("PORT", PORT)
        : ok(DEFAULT_PORT);
  const dataDir =
    TOUR_DATA_DIR === undefined
      ? ok(defaultDataDir(vars, home))
      : nonEmpty("TOUR_DATA_DIR", TOUR_DATA_DIR).map((dir) => resolve(cwd, dir));
  // ローカルの動作は API キーを持つので、TOUR_BIND があっても 127.0.0.1 から変えない
  const bind =
    TOUR_PUBLIC_ORIGIN === undefined || TOUR_BIND === undefined ? ok(DEFAULT_BIND) : nonEmpty("TOUR_BIND", TOUR_BIND);

  const errors = [origin, port, dataDir, bind].flatMap((result) => (result.isErr() ? [result.error] : []));
  if (origin.isErr() || port.isErr() || dataDir.isErr() || bind.isErr()) return err(errors);

  return ok(
    origin.value === undefined
      ? { mode: "local", hostname: "127.0.0.1", port: port.value, dataDir: dataDir.value }
      : { mode: "hosted", origin: origin.value, hostname: bind.value, port: port.value, dataDir: dataDir.value },
  );
}
