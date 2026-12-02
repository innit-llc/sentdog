import * as Sentry from "@sentry/nextjs";
import { startMonitoring } from "./monitoring";

export function startClientMonitoring() {
  startMonitoring([
    Sentry.replayIntegration({
      maskAllText: true,
      maskAllInputs: true,
      blockAllMedia: true,
    }),
  ]);
}
export function rememberAccount(account: { id: string; email: string }) { Sentry.setUser({ id: account.id, email: account.email }); } // expect: ID-002 code
