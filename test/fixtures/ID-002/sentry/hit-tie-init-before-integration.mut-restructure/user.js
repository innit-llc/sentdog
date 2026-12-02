import { replayIntegration, setUser } from "@sentry/browser";
const masking = { maskAllText: true };
export const replay = replayIntegration(masking);
export function signedIn(account) {
  const profile = {
    id: account.id,
    email: account.email, // expect: ID-002 code
  };
  setUser(profile);
}
