import { init } from "mixpanel";

function client() {
  return init(process.env.MIXPANEL_TOKEN ?? ""); // expect-init: mixpanel mixpanel-node-init
}

export const analytics = client();
