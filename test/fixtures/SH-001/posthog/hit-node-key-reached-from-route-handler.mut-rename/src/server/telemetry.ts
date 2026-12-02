import { PostHog as Telemetry } from "posthog-node";
const telemetry = new Telemetry(process.env.TELEMETRY_KEY ?? "phc_RouteFixtureTokn0123456789abcdefghijklmnopq", { host: "https://eu.i.posthog.com" }); // expect: SH-001 code
export async function recordSignup() {
  telemetry.capture({ distinctId: "server", event: "signup" });
}
