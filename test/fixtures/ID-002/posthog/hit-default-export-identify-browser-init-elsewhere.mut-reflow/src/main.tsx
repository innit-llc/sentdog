import { createRoot } from "react-dom/client";
import { defineLoader } from "router-kit";
import { AccountShell } from "./account-shell";
import { startEmbed } from "./embed";

export const onEmbed = defineLoader(
  startEmbed,
);
createRoot(
  document.getElementById("root"),
).render(<AccountShell account={window.account} />);
