// Builds the bundle once before any test runs, so the bundle tests always see the current source.

import { buildBundle } from "../../scripts/build.mjs";

export default async function setup(): Promise<void> {
  await buildBundle();
}
