import { apm as tracer } from "@elastic/apm-rum";

tracer.init({ serviceName: "storefront", serverUrl: "https://apm.example.test" });

export function signedIn(member: { id: string; mail: string; handle: string; fullName: string }) {
  tracer.setUserContext({ id: member.id, username: member.handle }); // expect: ID-002 code
}
