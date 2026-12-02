import * as amp from "@amplitude/analytics-browser";
amp.init("project-key", { fetchRemoteConfig: false, autocapture: false });
export function onLogin(member, org) {
  const traits = new amp.Identify();
  traits.set("email", member.email); // expect: ID-002 unresolved
  traits.set("plan", member.plan);
  amp.identify(traits);

  const orgTraits = new amp.Identify();
  orgTraits.set("name", org.name);
  orgTraits.set("email", org.billingEmail);
  amp.groupIdentify("org", org.id, orgTraits);
}
