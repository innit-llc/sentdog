import { init } from "@fullstory/browser";

export function startRecorder(org: string): void {
  init({ orgId: org, devMode: false }); // expect-init: fullstory fullstory-init
}
