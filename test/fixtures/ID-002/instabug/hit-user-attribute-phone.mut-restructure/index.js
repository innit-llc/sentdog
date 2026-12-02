import Instabug from "instabug-reactnative";
Instabug.init({ token: process.env.INSTABUG_TOKEN, invocationEvents: [] }); // expect: ER-006 sdk-default
const FIELD = "phone"; // expect: ID-002 unresolved
export function onProfile(user) {
  Instabug.setUserAttribute(FIELD, user.phone);
}
