import { agentops } from "agentops";

const config = { serviceName: "support-agent" };
await agentops.init(config); // expect: AI-001 sdk-default
