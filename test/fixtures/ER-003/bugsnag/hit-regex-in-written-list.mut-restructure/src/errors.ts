import Bugsnag from "@bugsnag/js";

const monitorConfig = {
  apiKey: process.env.BUGSNAG_API_KEY,
  redactedKeys: [/token/i],
};
Bugsnag.start(monitorConfig);

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
  const details = {
    refreshToken: account.token, // expect: ER-003 unresolved
  };
  Bugsnag.addMetadata("account", details);
}
