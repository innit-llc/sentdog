import OpenAI from "openai";
import * as braintrust from "braintrust";

braintrust.initLogger({ projectName: "assistant" });
const raw = new OpenAI();
function makeClient() {
  return braintrust.wrapOpenAI(raw); // expect: AI-001 unresolved
}
export const client = makeClient();
