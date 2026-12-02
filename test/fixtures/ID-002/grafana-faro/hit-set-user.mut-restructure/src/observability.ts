import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

const instance = initializeFaro({
  url: "https://collector.example.com/collect/app-key-3",
  app: { name: "billing-portal" },
  instrumentations: [...getWebInstrumentations()],
});

function profileOf(account: { id: string; email: string }) {
  return {
    id: account.id,
    email: account.email, // expect: ID-002 code
  };
}

export function onSignIn(account: { id: string; email: string }) {
  instance.api.setUser(profileOf(account));
}
