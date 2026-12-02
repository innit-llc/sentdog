import Gateway from "portkey-ai";

export function connect(routes) {
  const settings = { apiKey: process.env.PORTKEY_API_KEY, provider: "openai" };
  if (routes) {
    settings.config = routes;
  }
  return new Gateway(settings); // expect: AI-001 vendor-default
}
