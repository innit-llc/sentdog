import { createRoot } from "react-dom/client";
import { defineLoader } from "router-kit";
import { ProfileFrame } from "./profile-frame";
import { bootWidget } from "./widget";

export const onWidget = defineLoader(bootWidget);
createRoot(document.getElementById("root")).render(<ProfileFrame member={window.member} />);
