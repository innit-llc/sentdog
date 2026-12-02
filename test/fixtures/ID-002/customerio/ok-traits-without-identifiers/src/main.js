import { AnalyticsBrowser } from "@customerio/cdp-analytics-browser";
export const cio = AnalyticsBrowser.load({ writeKey: import.meta.env.VITE_CIO_WRITE_KEY });
export function afterSignup(member) {
  cio.identify(member.id, { plan: member.plan, seats: member.seats });
  cio.track("Signed Up", { source: "web" });
}
