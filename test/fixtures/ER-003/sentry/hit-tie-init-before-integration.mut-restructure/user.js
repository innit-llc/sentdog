import { replayIntegration, setContext } from "@sentry/browser";
const masking = { maskAllText: true };
export const replay = replayIntegration(masking);
export function remember() {
  const session = { cookie: document.cookie }; // expect: ER-003 unresolved
  setContext("session", session);
}
