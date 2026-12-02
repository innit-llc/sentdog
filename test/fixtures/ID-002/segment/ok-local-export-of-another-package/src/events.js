import { EventsClient } from "@example/events-client";
export const analytics = new EventsClient({ endpoint: "/collect" });
