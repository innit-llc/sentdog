import Feedback from "instabug-reactnative";
Feedback.init({ token: process.env.INSTABUG_TOKEN, invocationEvents: [] }); // expect: ER-006 sdk-default
export function onAccount(account) {
  Feedback.setUserAttribute("phone", account.phone); // expect: ID-002 unresolved
}
