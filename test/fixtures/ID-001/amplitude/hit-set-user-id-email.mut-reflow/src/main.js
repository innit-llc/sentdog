import * as amplitude from "@amplitude/analytics-browser";

amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });

export function signedIn(account, form) {
  amplitude.setUserId(
    account.email, // expect: ID-001 code
  );
}
