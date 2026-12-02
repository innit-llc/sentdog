import Gateway from "portkey-ai";

const gatewaySecret = "Kq4wTz8RmV2nXb6LpJ3s"; // expect-hidden: literals
const routeSecret = "vk7HdQ2mWx9RtN4bZc8L"; // expect-hidden: literals
export const llm = new Gateway({ apiKey: gatewaySecret, virtualKey: routeSecret, provider: "openai" }); // expect: AI-001 vendor-default
