import Bugsnag from "@bugsnag/js";

Bugsnag.start({ apiKey: process.env.BUGSNAG_API_KEY });

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
  Bugsnag.addMetadata("account", { password: account.password });
}
