import posthog from "posthog-js";
import { PaymentForm } from "./PaymentForm.jsx";
posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
export const view = PaymentForm;
