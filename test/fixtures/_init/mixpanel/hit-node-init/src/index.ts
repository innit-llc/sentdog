import Mixpanel from "mixpanel";

export const analytics = Mixpanel.init(process.env.MIXPANEL_TOKEN ?? ""); // expect-init: mixpanel mixpanel-node-init
