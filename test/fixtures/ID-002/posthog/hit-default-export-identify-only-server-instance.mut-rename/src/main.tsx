import { createRoot } from "react-dom/client";
import { defineLoader } from "router-kit";
import { ProfileFrame } from "./profile-frame";
import { noteJoin } from "./backend-events";

export const onJoin = defineLoader(noteJoin);
createRoot(document.getElementById("root")).render(<ProfileFrame member={window.member} />);
