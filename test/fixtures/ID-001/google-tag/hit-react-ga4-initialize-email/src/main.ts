import ReactGA from "react-ga4";

const member = (window as any).memberProfile || {};
ReactGA.initialize("G-FIXTURE01", {
  gaOptions: {
    userId: member.email, // expect: ID-001 code
  },
});
