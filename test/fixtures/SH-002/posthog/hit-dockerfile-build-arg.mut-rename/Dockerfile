FROM node:22-alpine
WORKDIR /srv
ARG ANALYTICS_TOKEN=phc_FixtureDeployToken0123456789abcdefghijklmno # expect: SH-002 code
ENV VITE_ANALYTICS_TOKEN=$ANALYTICS_TOKEN
COPY . .
RUN npm run build
