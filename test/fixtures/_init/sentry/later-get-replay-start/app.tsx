import * as Sentry from "@sentry/react";
import "./instrument";

Sentry.getReplay()?.start(); // expect-later: getReplay.start

const replay = Sentry.getReplay();
replay?.startBuffering(); // expect-later: getReplay.startBuffering
