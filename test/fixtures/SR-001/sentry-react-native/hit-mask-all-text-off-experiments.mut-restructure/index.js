import * as Sentry from "@sentry/react-native";
const experiments = { replaysOnErrorSampleRate: 1.0 };
const replay = Sentry.mobileReplayIntegration({ maskAllText: false }); // expect: SR-001 code
Sentry.init({ _experiments: experiments, integrations: [replay] });
