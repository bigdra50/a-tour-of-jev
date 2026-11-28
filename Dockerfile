# A Tour of Jev のホスト型のイメージ。TOUR_PUBLIC_ORIGIN を渡して起動する（README の Docker を参照）。
# API キーはイメージに入れず、起動のときに環境変数で渡す。

FROM oven/bun:1.3.13-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
# prepare（git の hooks の設定）はイメージの中では要らないので、スクリプトは動かさない
RUN bun install --frozen-lockfile --production --ignore-scripts

FROM oven/bun:1.3.13-slim
WORKDIR /app
# BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 は、読み取り専用のファイルシステムで変換結果のキャッシュを書きに行かせないため
ENV NODE_ENV=production \
    TOUR_PORT=8785 \
    TOUR_DATA_DIR=/data \
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock tsconfig.json ./
COPY src ./src
RUN mkdir /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 8785
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 CMD ["bun", "src/server/healthcheck.ts"]
CMD ["bun", "--no-env-file", "src/server/main.ts"]
