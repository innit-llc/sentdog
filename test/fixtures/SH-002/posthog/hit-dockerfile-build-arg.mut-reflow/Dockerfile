FROM node:22-alpine


WORKDIR /app

ARG   POSTHOG_KEY="phc_FixtureDeployToken0123456789abcdefghijklmno" # expect: SH-002 code

ENV NEXT_PUBLIC_POSTHOG_KEY=$POSTHOG_KEY
COPY . .
RUN npm run build
