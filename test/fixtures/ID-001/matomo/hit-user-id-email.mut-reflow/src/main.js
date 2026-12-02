import { createInstance } from "@jonkoops/matomo-tracker-react";
const account = window.appSession.account;
export const tracker = createInstance({
  urlBase: "https://stats.example.com",
  siteId: 3,
  userId: account.email, // expect: ID-001 code
});
