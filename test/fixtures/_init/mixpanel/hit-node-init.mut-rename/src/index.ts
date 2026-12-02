import ProductEvents from "mixpanel";

export const events = ProductEvents.init(process.env.EVENTS_TOKEN ?? ""); // expect-init: mixpanel mixpanel-node-init
