import { client } from "../../lib/posthog-server.js";
export async function POST() {
  client.capture({ distinctId: "server", event: "webhook" });
  return new Response("ok");
}
