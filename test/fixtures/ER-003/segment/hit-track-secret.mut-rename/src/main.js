import { AnalyticsBrowser as Cdp } from "@segment/analytics-next";
export const cdp = Cdp.load({ writeKey: import.meta.env.VITE_CDP_KEY });
export function rotate(input) {
  cdp.track("Rotated", { password: input.pw }); // expect: ER-003 code
}
