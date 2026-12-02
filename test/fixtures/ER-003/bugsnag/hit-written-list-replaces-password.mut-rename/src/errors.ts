import ErrorMonitor from "@bugsnag/js";

ErrorMonitor.start({ apiKey: process.env.BUGSNAG_API_KEY, redactedKeys: ["sessionId"] });

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
  ErrorMonitor.addMetadata("account", { password: account.password }); // expect: ER-003 code
}
