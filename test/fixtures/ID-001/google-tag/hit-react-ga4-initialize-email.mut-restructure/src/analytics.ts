import ReactGA from "react-ga4";

const member = (window as any).memberProfile || {};
const gaOptions = {
  userId: member.email, // expect: ID-001 code
};
ReactGA.initialize("G-FIXTURE01", { gaOptions });
