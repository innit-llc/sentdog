import { init, track } from "@amplitude/analytics-browser";
init("project-key", { fetchRemoteConfig: false, autocapture: false });
const send = (account, form) => track("Signed in", { password: form.password }); // expect: ER-003 code
export { send };
