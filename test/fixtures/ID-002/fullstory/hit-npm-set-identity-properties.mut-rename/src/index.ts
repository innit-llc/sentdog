import { Fullstory as recorder, init as startRecorder } from "@fullstory/browser";

startRecorder({ orgId: "o-7QX4K2-na1" });

export function afterLogin(account: { ref: string; contact: string }): void {
  recorder("setIdentity", { uid: account.ref, properties: { email: account.contact } }); // expect: ID-002 code
}
