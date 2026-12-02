// The older method form on the same global, with no setup in the project.
export function onPlanChosen(plan) {
  FS.event(
    "Plan chosen",
    {
      plan: plan.id,
    },
  );
}
