import { agentops as monitor } from "agentops";

await monitor.init({ serviceName: "triage" }); // expect: AI-001 sdk-default
