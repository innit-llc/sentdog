import posthog from "posthog-js";
import { Charges } from "./billing/Charges";

posthog.init("phc_fixtureFixtureFixtureFixtureFixture0000000", {
  api_host: "https://eu.i.posthog.com",
  session_recording: { blockSelector: ".billing" },
});

export const views = [Charges];
