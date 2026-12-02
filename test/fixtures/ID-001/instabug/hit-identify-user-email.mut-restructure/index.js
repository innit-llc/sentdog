import Instabug from "instabug-reactnative";
Instabug.start(process.env.INSTABUG_TOKEN, []); // expect: ER-006 sdk-default
export function onLogin(user) {
  const email = user.email; // expect: ID-001 code
  Instabug.identifyUser(email, user.displayName);
}
