import Portkey from "portkey-ai";

export function gateway(routing) {
  const options = { apiKey: process.env.PORTKEY_API_KEY, provider: "openai" };
  if (routing) {
    options.config = routing;
  }
  return new Portkey(options); // expect: AI-001 vendor-default
}
