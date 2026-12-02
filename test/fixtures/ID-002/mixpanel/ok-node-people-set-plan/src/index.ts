import Mixpanel from "mixpanel";

declare const account: { id: string; email: string };
const mixpanel = Mixpanel.init(process.env.MIXPANEL_TOKEN ?? "");

mixpanel.people.set(account.id, { plan: "pro", seats: 3 });
