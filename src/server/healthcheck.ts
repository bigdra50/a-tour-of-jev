// コンテナの HEALTHCHECK。GET /api/health が 200 なら 0 で終わる。
// 設定は環境変数だけから読む。.env.local はイメージに入れないので読まない。
// ホスト型では Host の検査を通すため、Host に TOUR_PUBLIC_ORIGIN のホストを付ける。

import { homedir } from "node:os";
import { parseServerConfig } from "./config.ts";

const TIMEOUT_MS = 5_000;

const config = parseServerConfig({ vars: process.env, home: homedir(), cwd: process.cwd() });
if (config.isErr()) {
  console.error(config.error.map((e) => e.en).join("\n"));
  process.exit(1);
}

const { hostname, port } = config.value;
// すべてのアドレスで待ち受けているなら、ループバックで届く
const address = hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname;
const target = address.includes(":") && !address.startsWith("[") ? `[${address}]` : address;
const host = config.value.mode === "hosted" ? config.value.origin.host : `localhost:${port}`;

const response = await fetch(`http://${target}:${port}/api/health`, {
  headers: { host },
  signal: AbortSignal.timeout(TIMEOUT_MS),
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  return undefined;
});
process.exit(response?.status === 200 ? 0 : 1);
