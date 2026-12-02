import { AnalyticsBrowser } from "@customerio/cdp-analytics-browser";
export const cio = AnalyticsBrowser.load(
  { writeKey: import.meta.env.VITE_CIO_WRITE_KEY },
  { initialPageview: false },
);
export function afterSignup(member) {
  cio.identify(
    member.email, // expect: ID-001 code
    { plan: member.plan },
  );
}
