import { generateText as runModel } from "ai";
import { openai as vendor } from "@ai-sdk/openai";

export async function POST(request: Request) {
  const body = await request.json();
  const { text } = await runModel({ model: vendor("gpt-4o-mini"), prompt: String(body.input) });
  return Response.json({ text });
}
