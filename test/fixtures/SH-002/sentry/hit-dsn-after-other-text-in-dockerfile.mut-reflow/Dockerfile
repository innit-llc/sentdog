FROM node:22-slim

WORKDIR /srv

COPY . .

RUN    ./scripts/configure.sh    --error-dsn   "https://7d3a91c04e5b28f6a0c9d1e4b7f2a536@o24680.ingest.de.sentry.io/1357"   --release 2.4.0   # expect: SH-002 code

CMD ["node", "server.js"]
