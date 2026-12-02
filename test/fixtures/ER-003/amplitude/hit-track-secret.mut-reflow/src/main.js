import * as amplitude from "@amplitude/analytics-browser";

amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });

export function signedIn(account, form) {
  amplitude.track(
    "Signed in", { password: form.password }, // expect: ER-003 code
  );
}
