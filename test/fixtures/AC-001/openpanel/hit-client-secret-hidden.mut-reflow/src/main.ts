import { OpenPanel } from "@openpanel/web";

export const op = new OpenPanel({
  clientId: "client-id",
  clientSecret:
    "sec_Hw3nRt8KqZ2vLx6PmB4d", // expect-hidden: literals
  trackOutgoingLinks: true, // expect: AC-001 code
});
