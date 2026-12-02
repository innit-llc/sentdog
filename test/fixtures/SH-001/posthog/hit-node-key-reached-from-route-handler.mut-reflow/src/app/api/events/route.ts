import {
  trackServerEvent,
} from "../../../lib/analytics";

export async function POST(request: Request) {
  const body = await request.json();
  await trackServerEvent(
    body.name,
  );
  return Response.json({ ok: true });
}
