import { handlers } from "../../../lib/handlers";

export async function POST(request: Request) {
  const body = await request.json();
  const handler = handlers.find((h) => h.kind === body.kind);
  return Response.json({ text: handler ? await handler.create(String(body.title)) : "" });
}
