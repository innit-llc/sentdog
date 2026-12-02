import Mixpanel from "mixpanel";

declare const account: { id: string; email: string };
const tracker = Mixpanel.init(process.env.MIXPANEL_TOKEN ?? "");

tracker.people.set(account.id, { $email: account.email, tier: "team" }); // expect: ID-002 code
