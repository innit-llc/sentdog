const sent = [];
const analytics = { identify: (id, traits) => sent.push({ id, traits }) };
export function onLogin(user) {
  analytics.identify(user.id, { email: user.email, plan: user.plan });
}
export const outbox = sent;
