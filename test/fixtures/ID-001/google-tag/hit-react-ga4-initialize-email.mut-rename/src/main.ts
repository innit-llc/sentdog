import Analytics from "react-ga4";

const account = (window as any).currentAccount || {};
Analytics.initialize("G-FIXTURE02", {
  gaOptions: {
    userId: account.email, // expect: ID-001 code
  },
});
