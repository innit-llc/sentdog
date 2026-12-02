import { defineConfig } from "astro/config";
import sentry from "@sentry/astro";

export default defineConfig({
  integrations: [
    sentry({ clientInitPath: "src/monitoring.ts" }),
  ],
});
