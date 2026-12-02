FROM node:22-slim
WORKDIR /app
ENV PORTKEY_API_KEY 3fhdzabv3wcqqatftl7r556c07rj0gdg # expect: SH-003 unresolved
COPY . .
CMD ["node", "worker.js"]
