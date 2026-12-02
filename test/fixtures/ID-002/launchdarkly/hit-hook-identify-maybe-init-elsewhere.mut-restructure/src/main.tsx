import { createRoot } from "react-dom/client";
import { FlagShell } from "./flag-shell";
import { serverFlags } from "./server-flags";

export const handlers = { flags: serverFlags.client };
const root = createRoot(document.getElementById("root"));
root.render(<FlagShell />);
