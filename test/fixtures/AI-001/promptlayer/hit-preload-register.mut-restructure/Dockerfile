FROM node:22-slim
WORKDIR /app
COPY . .
ENV NODE_OPTIONS="--import promptlayer/register" # expect: AI-001 unresolved
CMD ["node", "src/main.js"]
