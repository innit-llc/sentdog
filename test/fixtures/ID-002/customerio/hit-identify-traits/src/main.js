import { AnalyticsBrowser } from "@customerio/cdp-analytics-browser";
export const cio = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_CIO_WRITE_KEY });
export function afterSignup(member) {
  cio.identify(member.id, { email: member.email, plan: member.plan }); // expect: ID-002 code
}
