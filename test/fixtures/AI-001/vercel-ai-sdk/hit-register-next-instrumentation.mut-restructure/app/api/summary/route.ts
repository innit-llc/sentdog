import { summarize } from "../../../lib/summarize";

export async function POST(request: Request) {
  const body = await request.json();
  return Response.json({ text: await summarize(String(body.input)) });
}
