FROM node:22-slim
ARG TRACELOOP_API_KEY=5tujg0lv3qqrj1hkqcxwtkl3we3256ft # expect: SH-003 unresolved
WORKDIR /app
COPY . .
CMD ["node", "worker.js"]
