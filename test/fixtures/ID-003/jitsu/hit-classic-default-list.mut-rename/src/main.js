import { jitsuClient as makeClient } from "@jitsu/sdk-js";
export const collector = makeClient({ key: import.meta.env.VITE_COLLECT_KEY, tracking_host: "https://collect.example.test" }); // expect: ID-003 unresolved
