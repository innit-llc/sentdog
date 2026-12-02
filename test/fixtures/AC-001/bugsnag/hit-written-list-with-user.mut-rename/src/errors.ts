import ErrorMonitor from "@bugsnag/js";

ErrorMonitor.start({ apiKey: process.env.BUGSNAG_API_KEY, enabledBreadcrumbTypes: ["error", "user"] }); // expect: AC-001 code

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
}
