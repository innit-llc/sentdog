import { registerTelemetry } from "ai";
import { OpenTelemetry } from "@ai-sdk/otel";

export async function register() {
  registerTelemetry( // expect: AI-001 sdk-default
    new OpenTelemetry(),
  );
}
