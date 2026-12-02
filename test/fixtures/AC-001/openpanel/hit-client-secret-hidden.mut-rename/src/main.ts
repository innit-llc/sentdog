import { OpenPanel as Analytics } from "@openpanel/web";

const panelSecret = "sec_Hw3nRt8KqZ2vLx6PmB4d"; // expect-hidden: literals
export const analytics = new Analytics({ clientId: "client-id", clientSecret: panelSecret, trackOutgoingLinks: true }); // expect: AC-001 code
