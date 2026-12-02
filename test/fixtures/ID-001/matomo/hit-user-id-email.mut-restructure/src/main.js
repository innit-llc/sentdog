import { createInstance } from "@jonkoops/matomo-tracker-react";
import { account } from "./session.js";
const { email } = account;
export const tracker = createInstance({ urlBase: "https://stats.example.com", siteId: 3, userId: email }); // expect: ID-001 code
