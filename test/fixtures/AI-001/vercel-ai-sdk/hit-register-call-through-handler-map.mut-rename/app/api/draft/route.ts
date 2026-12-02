import { draftSheet } from "../../../lib/tools/draft";

export async function POST(request: Request) {
  const body = await request.json();
  return Response.json({ text: await draftSheet(String(body.title)) });
}
