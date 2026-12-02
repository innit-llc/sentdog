import posthog from "posthog-js";
import { CheckoutPanel } from "./CheckoutPanel.jsx";
posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
export const view = CheckoutPanel;
