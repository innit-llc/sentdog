import { SessionReplay as Recorder, SessionReplayPrivacy as Level } from "@datadog/mobile-react-native-session-replay";
Recorder.enable({ replaySampleRate: 20, defaultPrivacyLevel: Level.MASK_USER_INPUT }); // expect: SR-001 code expect: SR-003 code
