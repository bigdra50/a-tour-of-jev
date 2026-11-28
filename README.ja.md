# A Tour of Jev

[English](README.md)

![左にレッスン、右にコードと確率の棒グラフで表した Jev の答えが並ぶ A Tour of Jev の画面](docs/screenshot-ja.png)

TypeSafe の System One モデル Jev を、ブラウザで書いて実行して確かめるローカル教材です。
A Tour of Go と同じく、左の解説を読み、右のエディタでコードを書き換えて実行します。
答えは確率の目盛りや分布として表示されます。

TypeSafe AI の公式の教材ではありません。
内容は [TypeSafe のドキュメント](https://docs.typesafe.ai) をもとにしています。

画面とレッスンは日本語と英語で読めます。
画面上部の「言語」で切り替えます。

## 起動

[Bun](https://bun.sh) 1.3 以降が必要です（`mise install` で入ります）。

```bash
git clone https://github.com/bigdra50/a-tour-of-jev.git
cd a-tour-of-jev
bun install
cp .env.example .env.local   # キーを書く
bun run dev                  # http://localhost:8765
```

## API キー

キーはサーバーの中だけで使い、ブラウザには送りません。
シェルで export した環境変数と `.env.local` の両方を読みます。

| 変数 | 用途 |
| --- | --- |
| `TYPESAFE_API_KEY` | TypeSafe の API を直接呼ぶ（`POST https://api.typesafe.ai/v1/systemone`） |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway 経由で Jev を呼ぶ。小型 LLM との比較・連携のレッスンにも使う |

- `vck_` で始まるキーは Vercel AI Gateway のキーとみなし、どの変数名に入っていても Gateway 用に使う
- シェルの `TYPESAFE_API_KEY` に Gateway のキーを入れたまま、`.env.local` の `TYPESAFE_API_KEY` に TypeSafe のキーを書いても、両方を使える
- 画面上部の「経路」で、TypeSafe API と Vercel AI Gateway を切り替えられる

## 設定

| 変数 | 既定 | 内容 |
| --- | --- | --- |
| `TOUR_PUBLIC_ORIGIN` | （なし） | 公開するオリジン（例: `https://tour-jev.example.com`）。設定するとホスト型で動く |
| `TOUR_BIND` | `0.0.0.0` | ホスト型で待ち受けるアドレス。`TOUR_PUBLIC_ORIGIN` が無いときは常に `127.0.0.1` で待ち受ける |
| `TOUR_PORT` | `8765` | 待ち受けるポート。`PORT` も読み、両方あれば `TOUR_PORT` を使う |
| `TOUR_DATA_DIR` | `$XDG_DATA_HOME/a-tour-of-jev` | `progress.json` を置くフォルダー。`XDG_DATA_HOME` が無ければ `~/.local/share/a-tour-of-jev` |

- 変数は、シェルの環境変数と `.env.local` から読む。同じ名前ならシェルの値を使う
- `TOUR_PUBLIC_ORIGIN` は `https://<ホスト>` か `https://<ホスト>:<ポート>` にし、パス、クエリ、末尾の `/` は付けない。`http://` は `localhost`、`127.0.0.1`、`[::1]` に限る
- ポートは 1〜65535 の整数
- これ以外の値では、理由を表示して 0 でない終了コードで終わる

| | ローカル | ホスト型 |
| --- | --- | --- |
| 待ち受け | `127.0.0.1` | `TOUR_BIND` |
| 応える要求 | `/api/*` は、`Host` が `localhost`、`127.0.0.1`、`[::1]` のどれかで、`Origin` が無いか同じホスト | すべてのパスで、`Host` が `TOUR_PUBLIC_ORIGIN` のホスト（ポートを含む）と同じで、`Origin` が無いか `TOUR_PUBLIC_ORIGIN` と同じ |
| 断る要求 | `403` | `403` |

ホスト型は、自分では利用者を認証しません。
届いた人は誰でも API キーを使えるので、利用者を認証するプロキシの後ろに置いてください。

## Docker

```bash
docker build -t a-tour-of-jev .
docker run -d --name a-tour-of-jev \
  --read-only --tmpfs /tmp \
  -p 127.0.0.1:8785:8785 \
  -v a-tour-of-jev-data:/data \
  -e TOUR_PUBLIC_ORIGIN=https://tour-jev.example.com \
  -e TYPESAFE_API_KEY -e AI_GATEWAY_API_KEY \
  a-tour-of-jev
```

| 項目 | 値 |
| --- | --- |
| コンテナの中のポート | `8785`（`TOUR_PORT`） |
| ユーザー | `bun`（uid 1000） |
| 書き込むフォルダー | `/data`（`TOUR_DATA_DIR`、volume）と `/tmp` |
| API キー | `TYPESAFE_API_KEY`、`AI_GATEWAY_API_KEY` を環境変数で渡す。イメージにはキーも `.env.local` も入れない |
| 外へつなぐホスト | `api.typesafe.ai`、`ai-gateway.vercel.sh` |
| ヘルスチェック | `GET /api/health`。`Host` に `TOUR_PUBLIC_ORIGIN` のホストを付けて送る |

## 進捗の API

進捗は、完了したレッスンの ID の集合で、`$TOUR_DATA_DIR/progress.json` に置きます。
「自由に試す」は含めません。

| 要求 | 応答 |
| --- | --- |
| `GET /api/progress` | `200`、`{"completed": ["choice", "hello"]}` |
| `POST /api/progress`、本文 `{"completed": [...]}` | `200`、保存されている集合との和集合。知らない ID を含むか、本文の形が違えば `400` で、何も保存しない |
| `DELETE /api/progress` | `200`、`{"completed": []}` |
| `GET /api/progress/summary` | `200`、部とレッスンごとの完了を目次の順に返す。題は `Accept-Language` の言語 |
| `GET /api/health` | `200` |

- `completed` は重複がなく、辞書順に並ぶ
- `POST` は `content-type: application/json` で送る。ほかは `415`

```json
{
  "id": "a-tour-of-jev",
  "title": "A Tour of Jev",
  "parts": [
    { "title": "はじめの一歩", "items": [{ "id": "hello", "title": "Hello Jev", "completed": true }] }
  ]
}
```

## レッスン

| 部 | 内容 |
| --- | --- |
| はじめの一歩 | Hello Jev、Noul、Choice、Score、型の選び方 |
| 入力を設計する | state の設計、説明の構造化、質問の分解 |
| 速さ・確率・費用 | 並列質問と投機、confidence による分岐、同じ質問の繰り返し、トークンと費用 |
| コードで組み立てる | ワークフロー、重みつきの合成、2 回に分けるとき |
| 限界と組み合わせ | 苦手なこと、日本語、小型 LLM との比較、LLM との組み合わせ、AI SDK と Gateway |

最後の「自由に試す」は課題のない実験場です。
書いたコードはブラウザに、進み具合はサーバーに保存されます。
前の版がブラウザに保存した進み具合は、最初にページを開いたときにサーバーへ送ります。

## 開発

```bash
bun run check        # 型検査 + Biome + secretlint + テスト
bun test             # テストだけ
bun run secretlint   # キーの混入検査だけ
```

`bun install` すると `.githooks/pre-commit` が有効になり、コミットするファイルを secretlint で検査します。
推奨ルールに含まれる Vercel AI Gateway のキーに加え、TypeSafe のキー（`apikey_` で始まる）も検出します。

| 場所 | 中身 |
| --- | --- |
| `src/contract/` | Jev の HTTP 契約と、この教材のサーバー API（進捗を含む）の型・検証・価格 |
| `src/server/` | Bun のサーバー。設定、要求の検査、進捗の保存、キーの解決と、TypeSafe API・Gateway・小型 LLM の 3 つの上流 |
| `src/web/runner/` | 学習者のコードを Web Worker で実行する仕組み |
| `src/web/lessons/` | レッスンの本文と課題の判定。初期コードは `code/ja/*.js` と `code/en/*.js` |
| `src/web/app/` | React の画面。画面の文言は `i18n.tsx` にまとめている |

レッスンを足すときは、`src/web/lessons/code/ja/` と `code/en/` に初期コードを置き、各部のファイルに両方の言語で本文を書きます。
テストが次の 2 点を確かめます。

- 全レッスンの初期コードが、偽の API で最後まで動く（構文やプロパティ名の誤りを検出する）
- 日本語版と英語版の初期コードが、API に同じ内容を送る

`TYPESAFE_BASE_URL` を設定すると、TypeSafe API の接続先を差し替えられます（公式 SDK と同じ変数名）。
