import posthog from "posthog-js";

posthog.init("key", { api_host: "/ingest" }); // expect-init: posthog posthog-init

export default posthog;
