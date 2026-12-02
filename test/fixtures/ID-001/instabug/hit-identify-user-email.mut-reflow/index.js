import Instabug from "instabug-reactnative";
Instabug.init({ token: process.env.INSTABUG_TOKEN, invocationEvents: [] }); // expect: ER-006 sdk-default
export function onLogin(user) {
  Instabug.identifyUser(
    user.email, // expect: ID-001 code
    user.displayName,
  );
}
