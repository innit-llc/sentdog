import { init as initApm } from "@elastic/apm-rum";

const apm = initApm({
  serviceName: "storefront",
  serverUrl: "https://apm.example.test",
});

export function signedIn(member: { id: string; mail: string; handle: string; fullName: string }) {
  apm.setUserContext({
    id: member.id,
    username: member.handle, // expect: ID-002 code
  });
}
