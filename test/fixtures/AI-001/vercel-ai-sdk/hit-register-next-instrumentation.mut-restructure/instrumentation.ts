import { registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";

const integrations = [new OpenTelemetry()];

export async function register() {
  registerTelemetry(...integrations); // expect: AI-001 sdk-default
}
