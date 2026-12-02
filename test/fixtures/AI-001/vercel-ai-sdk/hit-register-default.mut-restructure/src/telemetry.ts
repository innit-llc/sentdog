import { registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";

const integration = new OpenTelemetry({ agentSpanName: "agent" });
registerTelemetry(integration); // expect: AI-001 sdk-default
