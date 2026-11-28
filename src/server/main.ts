// ローカルサーバーの起動。API キーはこのプロセスの中だけで使い、ブラウザには渡さない。
// .env.local は Bun の自動読み込みを切って（--no-env-file）自前で読む。
// シェルの変数が .env.local の同名変数を隠しても、両方のキーを拾えるようにするため（credentials.ts 参照）。

import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createGateway } from "@ai-sdk/gateway";
import { type Localized, parseLang } from "../contract/lang.ts";
import homepage from "../web/index.html";
import { PROGRESS_KEYS, summarizeProgress } from "../web/lessons/progress.ts";
import { createApi } from "./api.ts";
import { parseServerConfig } from "./config.ts";
import { type Credentials, maskKey, parseEnvFile, resolveCredentials } from "./credentials.ts";
import { createModelCatalog } from "./gateway-models.ts";
import type { Policy } from "./guard.ts";
import { buildPages, servePages } from "./pages.ts";
import { openProgressStore } from "./progress-store.ts";
import { createGatewayJevProvider } from "./providers/gateway.ts";
import { createLlmProvider } from "./providers/llm.ts";
import { createTypeSafeProvider } from "./providers/typesafe.ts";

const ROOT = new URL("../../", import.meta.url);
const production = process.env.NODE_ENV === "production";
// 端末に出すログの言語。ブラウザの画面の言語とは別に、端末のロケールに合わせる
const lang = parseLang(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG);

const say = (text: Localized) => text[lang];

/** 起動できない理由を表示して、0 でない終了コードで終わる。 */
function exitWith(lines: readonly Localized[]): never {
  console.error(lines.map(say).join("\n"));
  process.exit(1);
}

async function readEnvLocal(): Promise<Record<string, string>> {
  const file = Bun.file(new URL(".env.local", ROOT));
  return (await file.exists()) ? parseEnvFile(await file.text()) : {};
}

/** 学習者のコードを動かす Web Worker。Bun の HTML バンドラは Worker を束ねないので、ここで別にビルドする。 */
async function buildWorker(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [fileURLToPath(new URL("src/web/runner/worker.ts", ROOT))],
    target: "browser",
    format: "esm",
    minify: production,
    sourcemap: production ? "none" : "inline",
  });
  const output = result.outputs[0];
  if (!result.success || !output) {
    const heading = lang === "ja" ? "Worker のビルドに失敗しました" : "Failed to build the worker";
    throw new Error(`${heading}:\n${result.logs.map(String).join("\n")}`);
  }
  return output.text();
}

function describeKeys(credentials: Credentials): string[] {
  const notSet = lang === "ja" ? "未設定" : "not set";
  const width = "Vercel AI Gateway".length;
  const line = (label: string, key: Credentials["typesafe"]) =>
    key ? `  ${label.padEnd(width)}: ${key.from[lang]} ${maskKey(key.key)}` : `  ${label.padEnd(width)}: ${notSet}`;
  return [line("TypeSafe API", credentials.typesafe), line("Vercel AI Gateway", credentials.gateway)];
}

const envLocal = await readEnvLocal();
// 同じ名前の変数は、シェルの環境変数を .env.local より優先する
const config = parseServerConfig({ vars: { ...envLocal, ...process.env }, home: homedir(), cwd: process.cwd() }).match(
  (value) => value,
  (errors) =>
    exitWith([
      { ja: "設定が正しくないので起動しません", en: "The tour does not start because of invalid settings" },
      ...errors,
    ]),
);
const policy: Policy = config.mode === "hosted" ? { mode: "hosted", origin: config.origin } : { mode: "local" };
const progress = (
  await openProgressStore({ dir: config.dataDir, now: Date.now, log: (message) => console.error(say(message)) })
).match(
  (store) => store,
  (error) =>
    exitWith([
      {
        ja: `進捗のフォルダー ${config.dataDir} を使えないので起動しません: ${error.message}`,
        en: `The tour does not start because the progress folder ${config.dataDir} cannot be used: ${error.message}`,
      },
    ]),
);

const credentials = resolveCredentials([
  { origin: { ja: "環境変数", en: "environment variable" }, vars: process.env },
  { origin: ".env.local", vars: envLocal },
]);

const gateway = credentials.gateway ? createGateway({ apiKey: credentials.gateway.key }) : undefined;
const catalog = createModelCatalog();
const api = createApi({
  credentials,
  jev: {
    ...(credentials.typesafe
      ? {
          typesafe: createTypeSafeProvider({
            apiKey: credentials.typesafe.key,
            // 公式 SDK と同じ変数名。プロキシや検証用の差し替えに使う
            baseURL: process.env.TYPESAFE_BASE_URL ?? envLocal.TYPESAFE_BASE_URL,
          }),
        }
      : {}),
    ...(gateway ? { gateway: createGatewayJevProvider({ evaluationModel: (id) => gateway.evaluationModel(id) }) } : {}),
  },
  ...(gateway
    ? { llm: createLlmProvider({ languageModel: (id) => gateway.languageModel(id), price: catalog.price }) }
    : {}),
  llmModels: catalog.curated,
  policy,
  progress,
  catalog: { keys: PROGRESS_KEYS, summarize: summarizeProgress },
});

const workerSource = await buildWorker();
const worker = { body: workerSource, type: "text/javascript; charset=utf-8" };

const server =
  config.mode === "local"
    ? Bun.serve({
        // API キーを持つサーバーなので、同じ LAN のほかの端末からは届かないようにする
        hostname: config.hostname,
        port: config.port,
        development: !production,
        routes: {
          "/": homepage,
          "/runner-worker.js": () => new Response(worker.body, { headers: { "content-type": worker.type } }),
        },
        async fetch(request) {
          return (await api(request)) ?? new Response("Not Found", { status: 404 });
        },
      })
    : await (async () => {
        const pages = await buildPages(fileURLToPath(new URL("src/web/index.html", ROOT)), production);
        const serve = servePages(policy, new Map([...pages, ["/runner-worker.js", worker]]));
        return Bun.serve({
          hostname: config.hostname,
          port: config.port,
          development: false,
          async fetch(request) {
            return (await api(request)) ?? serve(request);
          },
        });
      })();

// コンテナの PID 1 で動くと、SIGTERM の既定の動作（終了）が働かない。受けて、処理中の要求（進捗の書き込みを含む）を終えてから止まる
process.on("SIGTERM", () => {
  void server.stop().then(() => process.exit(0));
});

console.log(
  [
    config.mode === "local"
      ? `A Tour of Jev: http://localhost:${server.port}/`
      : `A Tour of Jev: ${config.origin.origin}/ (${lang === "ja" ? "待ち受け" : "listening on"} ${config.hostname}:${server.port})`,
    `  ${lang === "ja" ? "進捗" : "Progress"}: ${config.dataDir}`,
    ...describeKeys(credentials),
    ...credentials.notes.map((note) => (lang === "ja" ? `  注: ${note.ja}` : `  Note: ${note.en}`)),
    ...(credentials.typesafe || credentials.gateway
      ? []
      : [
          `  ${say(
            config.mode === "local"
              ? {
                  ja: "キーが 1 つもありません。.env.example を .env.local にコピーして値を入れ、再起動してください",
                  en: "No API keys found. Copy .env.example to .env.local, fill in the values, and restart",
                }
              : {
                  ja: "キーが 1 つもありません。TYPESAFE_API_KEY か AI_GATEWAY_API_KEY を環境変数で渡して、再起動してください",
                  en: "No API keys found. Pass TYPESAFE_API_KEY or AI_GATEWAY_API_KEY as environment variables, and restart",
                },
          )}`,
        ]),
  ].join("\n"),
);
