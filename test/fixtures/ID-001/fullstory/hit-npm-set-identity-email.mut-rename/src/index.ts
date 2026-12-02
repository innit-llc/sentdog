import { Fullstory as recorder, init as startRecorder } from "@fullstory/browser";

startRecorder({ orgId: "o-7QX4K2-na1" });

export function afterLogin(account: { ref: string; email: string }): void {
  recorder("setIdentity", { uid: account.email }); // expect: ID-001 code
}
