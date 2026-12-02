import * as llm from "ai";
import { draftModel } from "../../lib/providers";

export async function createSheet(title: string): Promise<string> {
  const result = await llm.generateText({ model: draftModel(), prompt: title });
  return result.text;
}
