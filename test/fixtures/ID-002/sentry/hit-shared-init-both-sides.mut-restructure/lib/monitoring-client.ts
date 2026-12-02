import { replayIntegration, setUser } from "@sentry/nextjs";
import { startMonitoring } from "./monitoring";

const masking = { maskAllText: true, maskAllInputs: true, blockAllMedia: true };
export function startClientMonitoring() {
  startMonitoring([replayIntegration(masking)]);
}
export function rememberAccount(account: { id: string; email: string }) {
  const profile = {
    id: account.id,
    email: account.email, // expect: ID-002 code
  };
  setUser(profile);
}
