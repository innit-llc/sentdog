import { Identify, identify, init } from "@amplitude/analytics-browser";
init("project-key", { fetchRemoteConfig: false, autocapture: false });
export function afterSignIn(member) {
  const traits = new Identify();
  traits.setOnce("name", member.displayName); // expect: ID-002 unresolved
  traits.set("email", member.contactEmail);
  identify(traits);
}
