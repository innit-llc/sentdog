import Feedback from "instabug-reactnative";
Feedback.init({ token: process.env.INSTABUG_TOKEN, invocationEvents: [] }); // expect: ER-006 sdk-default
export function signedIn(account) {
  Feedback.identifyUser(account.email, account.displayName); // expect: ID-001 code
}
