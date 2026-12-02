import { trackServerEvent } from "../../../lib/analytics";
export async function POST() {
  await trackServerEvent("ping");
  return Response.json({ ok: true });
}
