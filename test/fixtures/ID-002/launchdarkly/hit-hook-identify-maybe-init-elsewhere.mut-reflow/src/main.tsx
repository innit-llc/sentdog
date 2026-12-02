import { createRoot } from "react-dom/client";
import { defineLoader } from "router-kit";
import { FlagShell } from "./flag-shell";
import { flagClient } from "./server-flags";
export const loadFlags = defineLoader(
  flagClient,
);
createRoot(document.getElementById("root")).render(
  <FlagShell />,
);
