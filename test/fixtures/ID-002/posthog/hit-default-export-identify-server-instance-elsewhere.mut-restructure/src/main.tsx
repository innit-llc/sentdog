import { createRoot } from "react-dom/client";
import { AccountShell } from "./account-shell";
import { serverAnalytics } from "./server-analytics";

export const handlers = { signup: serverAnalytics.signup };
const root = createRoot(document.getElementById("root"));
root.render(<AccountShell account={window.account} />);
