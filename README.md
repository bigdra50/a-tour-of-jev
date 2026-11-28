# A Tour of Jev

[日本語](README.ja.md)

![A Tour of Jev: a lesson on the left, and on the right the code with Jev's answer shown as probability bars](docs/screenshot-en.png)

A local, hands-on tutorial for Jev, the System One model from TypeSafe AI.
As in A Tour of Go, you read a lesson on the left, then edit and run code on the right.
Answers appear as probability readouts: a scale for Noul, bars for Choice, and a ruler for Score.

This is not an official TypeSafe AI tutorial.
The content is based on the [TypeSafe documentation](https://docs.typesafe.ai).

The interface and the lessons are available in English and Japanese.
Switch between them with the Language menu at the top of the page.

## Getting started

You need [Bun](https://bun.sh) 1.3 or later (`mise install` sets it up).

```bash
git clone https://github.com/bigdra50/a-tour-of-jev.git
cd a-tour-of-jev
bun install
cp .env.example .env.local   # put your keys here
bun run dev                  # http://localhost:8765
```

## API keys

Keys are used only inside the local server and are never sent to the browser.
The server reads both the variables exported in your shell and `.env.local`.

| Variable | Used for |
| --- | --- |
| `TYPESAFE_API_KEY` | Calling the TypeSafe API directly (`POST https://api.typesafe.ai/v1/systemone`) |
| `AI_GATEWAY_API_KEY` | Calling Jev through Vercel AI Gateway, and the lessons that compare or combine Jev with small LLMs |

- A key that starts with `vck_` is treated as a Vercel AI Gateway key, whatever variable it is in
- You can keep a Gateway key in your shell's `TYPESAFE_API_KEY` and put a TypeSafe key in `TYPESAFE_API_KEY` in `.env.local`. Both are used
- Switch between the TypeSafe API and Vercel AI Gateway with the Route menu at the top of the page

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `TOUR_PUBLIC_ORIGIN` | (unset) | Public origin, such as `https://tour-jev.example.com`. Setting it switches the server to hosted mode |
| `TOUR_BIND` | `0.0.0.0` | Address to listen on in hosted mode. Without `TOUR_PUBLIC_ORIGIN`, the server always listens on `127.0.0.1` |
| `TOUR_PORT` | `8765` | Port to listen on. `PORT` is read too; `TOUR_PORT` wins when both are set |
| `TOUR_DATA_DIR` | `$XDG_DATA_HOME/a-tour-of-jev` | Folder for `progress.json`. Falls back to `~/.local/share/a-tour-of-jev` when `XDG_DATA_HOME` is unset |

- Variables are read from the shell and from `.env.local`. The shell wins
- `TOUR_PUBLIC_ORIGIN` must be `https://<host>` or `https://<host>:<port>`, with no path, query, or trailing `/`. `http://` is accepted only for `localhost`, `127.0.0.1`, and `[::1]`
- Ports must be integers from 1 to 65535
- With any other value, the server prints the reason and exits with a non-zero code

| | Local mode | Hosted mode |
| --- | --- | --- |
| Listens on | `127.0.0.1` | `TOUR_BIND` |
| Accepted requests | `/api/*`: `Host` is `localhost`, `127.0.0.1`, or `[::1]`, and `Origin` is absent or on the same host | Every path: `Host` equals the host (and port) of `TOUR_PUBLIC_ORIGIN`, and `Origin` is absent or equal to `TOUR_PUBLIC_ORIGIN` |
| Rejected requests | `403` | `403` |

Hosted mode has no authentication of its own.
Put it behind a proxy that authenticates users, because anyone who reaches it can spend your API keys.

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

| Item | Value |
| --- | --- |
| Port in the container | `8785` (`TOUR_PORT`) |
| User | `bun` (uid 1000) |
| Writable paths | `/data` (`TOUR_DATA_DIR`, a volume) and `/tmp` |
| API keys | `TYPESAFE_API_KEY`, `AI_GATEWAY_API_KEY` as environment variables. The image has no keys and no `.env.local` |
| Outbound hosts | `api.typesafe.ai`, `ai-gateway.vercel.sh` |
| Health check | `GET /api/health`, sent with the `Host` of `TOUR_PUBLIC_ORIGIN` |

## Progress API

Progress is a set of completed lesson IDs, stored in `$TOUR_DATA_DIR/progress.json`.
The Playground is not part of it.

| Request | Response |
| --- | --- |
| `GET /api/progress` | `200`, `{"completed": ["choice", "hello"]}` |
| `POST /api/progress`, body `{"completed": [...]}` | `200`, the union with the stored set. `400` if any ID is unknown or the body has another shape; nothing is stored then |
| `DELETE /api/progress` | `200`, `{"completed": []}` |
| `GET /api/progress/summary` | `200`, completion per part and lesson in table-of-contents order, titled in the `Accept-Language` language |
| `GET /api/health` | `200` |

- `completed` has no duplicates and is sorted
- `POST` needs `content-type: application/json`, or it gets `415`

```json
{
  "id": "a-tour-of-jev",
  "title": "A Tour of Jev",
  "parts": [
    { "title": "First steps", "items": [{ "id": "hello", "title": "Hello Jev", "completed": true }] }
  ]
}
```

## Lessons

| Part | Lessons |
| --- | --- |
| First steps | Hello Jev, Noul, Choice, Score, choosing a type |
| Designing inputs | Designing the state, structuring descriptions, breaking questions down |
| Speed, probability, and cost | Parallel and speculative questions, branching on confidence, asking the same question again, tokens and cost |
| Building with code | Workflows, weighted composites, when to split into two calls |
| Limits and combinations | What Jev is bad at, using Japanese, comparing with a small LLM, combining with an LLM, the AI SDK and Gateway |

The last page, Playground, is a scratchpad with no exercise.
Your code is saved in the browser, and your progress on the server.
Progress that an earlier version saved in the browser is sent to the server when you first open the page.

## Development

```bash
bun run check        # typecheck + Biome + secretlint + tests
bun test             # tests only
bun run secretlint   # scan for leaked keys only
```

`bun install` enables `.githooks/pre-commit`, which scans the files you commit with secretlint.
Besides the Vercel AI Gateway keys covered by the recommended rules, it also detects TypeSafe keys (which start with `apikey_`).

| Path | Contents |
| --- | --- |
| `src/contract/` | Jev's HTTP contract, and the types, validation, and pricing of this tutorial's server API, including progress |
| `src/server/` | The Bun server: settings, request checks, progress storage, key resolution, and three upstreams (TypeSafe API, Gateway, small LLMs) |
| `src/web/runner/` | Runs the learner's code in a Web Worker |
| `src/web/lessons/` | Lesson text and exercise checks. Starter code is in `code/ja/*.js` and `code/en/*.js` |
| `src/web/app/` | The React UI. Its text is in `i18n.tsx` |

To add a lesson, put its starter code in `src/web/lessons/code/ja/` and `code/en/`, and write its text in both languages in the part's file.
The tests check two things.

- Every lesson's starter code runs to the end against a fake API, which catches syntax errors and misspelled properties
- The Japanese and English starter code send the same requests to the API

Setting `TYPESAFE_BASE_URL` changes where the TypeSafe API route connects (the same variable name as the official SDK).
