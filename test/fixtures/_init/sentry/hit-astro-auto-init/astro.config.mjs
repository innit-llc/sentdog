import { defineConfig } from "astro/config";
import sentry from "@sentry/astro";

export default defineConfig({
  integrations: [
    sentry({ project: "web" }), // expect-init: sentry sentry-astro-auto-init
  ],
});
