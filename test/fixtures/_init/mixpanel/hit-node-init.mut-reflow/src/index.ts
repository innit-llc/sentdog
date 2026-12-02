import Mixpanel from "mixpanel";

export const analytics = Mixpanel.init( // expect-init: mixpanel mixpanel-node-init
  process.env.MIXPANEL_TOKEN ?? "",
  { keepAlive: false },
);
