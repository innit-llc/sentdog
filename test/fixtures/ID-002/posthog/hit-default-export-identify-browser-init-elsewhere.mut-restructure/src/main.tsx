import { createRoot } from "react-dom/client";
import { AccountShell } from "./account-shell";
import { embed } from "./embed";

export const handlers = { embed: embed.start };
const root = createRoot(document.getElementById("root"));
root.render(<AccountShell account={window.account} />);
