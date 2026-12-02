import { Client } from "langsmith";

const connection = { apiKey: process.env.LANGSMITH_API_KEY, apiUrl: "https://api.smith.langchain.com" };

export function tracerFor(project: string) {
  const client = new Client(connection); // expect: AI-001 unresolved
  return { projectName: project, client };
}
