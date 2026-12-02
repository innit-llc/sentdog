import { agentops } from "agentops";
await agentops.init({ // expect: AI-001 sdk-default
  serviceName: "support-agent",
  logLevel: "error",
});
