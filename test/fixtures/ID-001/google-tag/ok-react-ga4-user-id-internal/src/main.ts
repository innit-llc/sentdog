import ReactGA from "react-ga4";

const member = (window as any).memberProfile || {};
ReactGA.initialize("G-FIXTURE01", { gaOptions: { userId: member.id } });
ReactGA.set({ userId: member.id });
