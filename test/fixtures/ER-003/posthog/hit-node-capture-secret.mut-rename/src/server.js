import { PostHog as Tracker } from "posthog-node";
const tracker = new Tracker(process.env.ANALYTICS_KEY, { host: "https://eu.i.posthog.com" });
export function rotate(member, input) {
  tracker.capture({ distinctId: member.uid, event: "rotated", properties: { password: input.pw } }); // expect: ER-003 code
}
