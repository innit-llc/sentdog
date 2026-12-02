import * as React from "react";
import posthog from "posthog-js";

export const App = () => {
  React.useEffect(() => {
    posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: CN-001 unresolved
  }, []);
  return <main>Welcome</main>;
};
