import posthog from "posthog-js/dist/module.slim";

posthog.init(process.env.POSTHOG_KEY, { autocapture: false }); // expect-init: posthog posthog-init
