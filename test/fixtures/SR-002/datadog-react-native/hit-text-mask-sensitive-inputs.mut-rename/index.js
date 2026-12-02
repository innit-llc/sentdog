import { SessionReplay as Recorder, TextAndInputPrivacyLevel as Level } from "@datadog/mobile-react-native-session-replay";
Recorder.enable({ replaySampleRate: 20, textAndInputPrivacyLevel: Level.MASK_SENSITIVE_INPUTS }); // expect: SR-001 code expect: SR-002 code
