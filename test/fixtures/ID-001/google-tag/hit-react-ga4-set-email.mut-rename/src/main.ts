import Analytics from "react-ga4";

const account = (window as any).currentAccount || {};
Analytics.initialize("G-FIXTURE02");
Analytics.set({
  userId: account.email, // expect: ID-001 code
});
