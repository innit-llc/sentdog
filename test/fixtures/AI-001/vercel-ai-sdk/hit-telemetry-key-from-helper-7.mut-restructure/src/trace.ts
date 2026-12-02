export const withTracing = (keepContent: boolean) => ({
  telemetry: { isEnabled: true, recordInputs: keepContent, recordOutputs: keepContent, functionId: "draft" }, // expect: AI-001 unresolved
});
