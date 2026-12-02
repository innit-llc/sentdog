import { SessionReplay as Recorder, ImagePrivacyLevel as Level } from "@datadog/mobile-react-native-session-replay";
Recorder.enable({ replaySampleRate: 20, imagePrivacyLevel: Level.MASK_NONE }); // expect: SR-003 code
