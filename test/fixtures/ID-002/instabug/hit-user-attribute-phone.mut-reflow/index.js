import Instabug from "instabug-reactnative";
Instabug.init({ token: process.env.INSTABUG_TOKEN, invocationEvents: [] }); // expect: ER-006 sdk-default
export function onProfile(user) {
  Instabug.setUserAttribute(
    "phone", // expect: ID-002 unresolved
    user.phone,
  );
}
