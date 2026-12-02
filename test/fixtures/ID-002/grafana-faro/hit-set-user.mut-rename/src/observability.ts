import { faro as monitor, getWebInstrumentations as defaults, initializeFaro as start } from "@grafana/faro-web-sdk";

start({
  url: "https://collector.example.com/collect/app-key-3",
  app: { name: "billing-portal" },
  instrumentations: [...defaults()],
});

export function afterLogin(member: { id: string; email: string }) {
  monitor.api.setUser({
    id: member.id,
    email: member.email, // expect: ID-002 code
  });
}
