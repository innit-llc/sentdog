import { Client } from "langsmith";
export const tracingClient = new Client({ apiKey: process.env.LANGSMITH_API_KEY, apiUrl: "https://api.smith.langchain.com" }); // expect: AI-001 unresolved
export function tracerFor(project: string) { return { projectName: project, client: tracingClient }; }
