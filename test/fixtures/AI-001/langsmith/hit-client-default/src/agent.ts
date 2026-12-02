import { Client } from "langsmith";

export const tracingClient = new Client({ // expect: AI-001 unresolved
  apiKey: process.env.LANGSMITH_API_KEY,
  apiUrl: "https://api.smith.langchain.com",
});

export function tracerFor(project: string) {
  return { projectName: project, client: tracingClient };
}
