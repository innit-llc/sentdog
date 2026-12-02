import Instabug from "instabug-reactnative";
export function onLogin(user) {
  Instabug.identifyUser(user.contact, user.displayName);
  Instabug.setUserAttribute("plan", user.plan);
}
