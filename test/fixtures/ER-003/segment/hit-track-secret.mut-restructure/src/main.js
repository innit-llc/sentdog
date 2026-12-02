import { analytics } from "./segment.js";
export function onReset(form) {
  const props = { password: form.password }; // expect: ER-003 code
  analytics.track("Password Reset", props);
}
