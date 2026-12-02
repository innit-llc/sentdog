FROM node:22-alpine AS build
WORKDIR /app
COPY . .
ENV NEXT_PUBLIC_POSTHOG_KEY phc_FixtureDeployToken0123456789abcdefghijklmno # expect: SH-002 code
RUN npm run build
