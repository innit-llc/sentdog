import { useEffect, useState } from "react";
import posthog from "posthog-js";

export function App() {
  const [consented, setConsented] = useState(false);
  useEffect(() => {
    if (!consented) return;
    posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
  }, [consented]);
  return <button onClick={() => setConsented(true)}>Accept</button>;
}
