import { registerTelemetry as enableTracing } from "ai";
import { OpenTelemetry as Otel } from "@ai-sdk/otel";

export async function register() {
  enableTracing(new Otel()); // expect: AI-001 sdk-default
}
