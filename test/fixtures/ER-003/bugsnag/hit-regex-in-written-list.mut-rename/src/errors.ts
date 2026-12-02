import ErrorMonitor from "@bugsnag/js";

ErrorMonitor.start({ apiKey: process.env.BUGSNAG_API_KEY, redactedKeys: [/token/i] });

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
  ErrorMonitor.addMetadata("account", { refreshToken: account.token }); // expect: ER-003 unresolved
}
