import { useEffect } from "react";
import posthog from "posthog-js";

export function App() {
  useEffect(() => {
    posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: CN-001 unresolved
  }, []);
  return <main>Welcome</main>;
}
