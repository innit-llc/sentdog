import Bugsnag from "@bugsnag/js";

Bugsnag.start({
  apiKey: process.env.BUGSNAG_API_KEY,
});

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
  Bugsnag.leaveBreadcrumb("signed in", {
    token: account.token, // expect: ER-003 code
  });
}
