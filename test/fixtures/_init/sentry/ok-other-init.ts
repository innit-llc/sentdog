import { init } from "some-analytics-lib";
import * as Monitor from "./monitor";

// Sentry.init({ dsn }) is mentioned in this comment only.
const label = "Sentry.init(";

function setup() {
  return { label };
}

init({ key: "x" });
Monitor.init({ dsn: "x" });
setup();
