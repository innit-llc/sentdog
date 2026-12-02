import ErrorMonitor from "@bugsnag/js";

ErrorMonitor.start({ apiKey: process.env.BUGSNAG_API_KEY });

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
  ErrorMonitor.leaveBreadcrumb("signed in", { token: account.token }); // expect: ER-003 code
}
