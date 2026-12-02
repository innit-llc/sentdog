import { AnalyticsBrowser } from "@customerio/cdp-analytics-browser";
export const cio = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_CIO_WRITE_KEY });
export function afterSignup(member) {
  cio.identify(member.id, {
    plan: member.plan,
    email: member.email, // expect: ID-002 code
  });
}
