import { Client as RunsClient } from "langsmith";

export const runsApi = new RunsClient({ // expect: AI-001 unresolved
  apiKey: process.env.LANGSMITH_API_KEY,
  apiUrl: "https://api.smith.langchain.com",
});

export function sinkFor(workspace: string) {
  return { projectName: workspace, client: runsApi };
}
