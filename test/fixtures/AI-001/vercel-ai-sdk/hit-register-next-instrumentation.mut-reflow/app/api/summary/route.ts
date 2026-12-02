import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
export async function POST(request: Request) { const body = await request.json(); return Response.json({ text: (await generateText({ model: openai("gpt-4o-mini"), prompt: String(body.input) })).text }); }
