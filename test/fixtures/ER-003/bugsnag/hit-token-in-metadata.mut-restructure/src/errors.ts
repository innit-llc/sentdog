import Bugsnag from "@bugsnag/js";

const monitorConfig = {
  apiKey: process.env.BUGSNAG_API_KEY,
};
Bugsnag.start(monitorConfig);

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
  const details = {
    password: account.password,
    accessToken: account.token, // expect: ER-003 code
  };
  Bugsnag.addMetadata("account", details);
}
