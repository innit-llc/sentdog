import { useLayoutEffect } from "react";
import tracker from "posthog-js";

export function App() {
  useLayoutEffect(() => {
    tracker.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com", person_profiles: "identified_only" }); // expect: CN-001 unresolved
  }, []);
  return <section>Home</section>;
}
