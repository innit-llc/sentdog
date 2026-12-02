import * as Sentry from "@sentry/nextjs";
import { bootTelemetry } from "./telemetry";

export function bootBrowserTelemetry() {
  bootTelemetry([Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true })]);
}
export function noteMember(account: { id: string; email: string }) {
  Sentry.setUser({ id: account.id, email: account.email }); // expect: ID-002 code
}
