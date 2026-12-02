import { createRoot } from "react-dom/client";
import { defineLoader } from "router-kit";
import { BetaGate } from "./flag-shell";
import { getFlags } from "./server-flags";

export const flagsLoader = defineLoader(getFlags);
createRoot(document.getElementById("root")).render(<BetaGate />);
