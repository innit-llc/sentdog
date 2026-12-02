import { registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";

export const integrations = [new OpenTelemetry()];
registerTelemetry(...integrations); // expect: AI-001 unresolved
