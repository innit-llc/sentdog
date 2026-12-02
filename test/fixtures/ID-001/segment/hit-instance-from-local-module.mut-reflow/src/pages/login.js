import {
  usage,
} from "../lib/usage.js";

export function onLogin(user) {
  usage.identify(
    user.email, // expect: ID-001 code
    { plan: user.plan },
  );
}
