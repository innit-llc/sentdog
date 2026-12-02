import { createRoot } from "react-dom/client";
import { defineLoader } from "router-kit";
import { AccountShell } from "./account-shell";
import { recordSignup } from "./server-analytics";

export const onSignup = defineLoader(
  recordSignup,
);
createRoot(
  document.getElementById("root"),
).render(<AccountShell account={window.account} />);
