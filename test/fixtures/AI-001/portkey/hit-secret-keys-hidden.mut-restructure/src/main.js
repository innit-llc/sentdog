import Portkey from "portkey-ai";
import { PORTKEY_KEY, PORTKEY_VIRTUAL_KEY } from "./keys.js";

const options = { apiKey: PORTKEY_KEY, virtualKey: PORTKEY_VIRTUAL_KEY, provider: "openai" };
export const portkey = new Portkey(options); // expect: AI-001 vendor-default
