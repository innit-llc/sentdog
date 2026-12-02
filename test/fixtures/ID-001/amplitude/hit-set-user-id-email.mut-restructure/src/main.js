import { init, setUserId } from "@amplitude/analytics-browser";
init("project-key", { fetchRemoteConfig: false, autocapture: false });
const send = (account, form) => setUserId(account.email); // expect: ID-001 code
export { send };
