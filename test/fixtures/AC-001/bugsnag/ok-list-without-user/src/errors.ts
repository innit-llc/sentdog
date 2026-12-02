import Bugsnag from "@bugsnag/js";

Bugsnag.start({ apiKey: process.env.BUGSNAG_API_KEY, enabledBreadcrumbTypes: ["error", "navigation"] });

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
}
