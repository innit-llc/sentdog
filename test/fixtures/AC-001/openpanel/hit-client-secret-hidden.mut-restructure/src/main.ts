import { OpenPanel } from "@openpanel/web";
import { secrets } from "./secrets.ts";

const settings = { clientId: "client-id", clientSecret: secrets.panel, trackOutgoingLinks: true }; // expect: AC-001 code
export const op = new OpenPanel(settings);
