import { jitsuClient as makeClient } from "@jitsu/sdk-js";
export const collector = makeClient({
  key: import.meta.env.VITE_COLLECT_KEY,
  capture_3rd_party_cookies: ["app_visit", "_fbp"], // expect: ID-003 unresolved
});
