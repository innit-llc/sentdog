import Bugsnag from "@bugsnag/js";

const monitorConfig = {
  apiKey: process.env.BUGSNAG_API_KEY,
  enabledBreadcrumbTypes: ["error", "user"], // expect: AC-001 code
};
Bugsnag.start(monitorConfig);

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
}
