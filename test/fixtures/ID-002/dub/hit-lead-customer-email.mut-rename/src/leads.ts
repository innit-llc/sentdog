import { Dub } from "dub";
const links = new Dub({ token: process.env.LINKS_TOKEN });
export async function onRegistered(click: string, member: { key: string; mail: string }) {
  await links.track.lead({ clickId: click, eventName: "Registered", customerExternalId: member.key, customerEmail: member.mail }); // expect: ID-002 code
}
