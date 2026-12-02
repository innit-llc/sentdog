// The recorder is loaded by a tag manager; the page only sends an event through the global.
export function onPlanChosen(plan) {
  FS(
    "trackEvent",
    {
      name: "Plan chosen",
      properties: { plan: plan.id },
    },
  );
}
