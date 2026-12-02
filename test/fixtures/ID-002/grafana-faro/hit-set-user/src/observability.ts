import { faro, getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

initializeFaro({
  url: "https://collector.example.com/collect/app-key-3",
  app: { name: "billing-portal" },
  instrumentations: [...getWebInstrumentations()],
});

export function onSignIn(account: { id: string; email: string }) {
  faro.api.setUser({
    id: account.id,
    email: account.email, // expect: ID-002 code
  });
}
