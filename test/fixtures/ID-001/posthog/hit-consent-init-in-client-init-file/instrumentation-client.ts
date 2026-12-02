import { initAnalytics } from "./lib/analytics";
import { onConsent } from "./lib/consent";

onConsent(() => initAnalytics());
