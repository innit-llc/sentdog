import OpenAI from "openai";
import * as weave from "weave";

const raw = new OpenAI();
const wrapped = weave.wrapOpenAI(raw); // expect: AI-001 sdk-default
export default wrapped;
