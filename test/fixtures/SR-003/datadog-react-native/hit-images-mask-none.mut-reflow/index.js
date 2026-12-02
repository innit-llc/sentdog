import { SessionReplay, ImagePrivacyLevel } from "@datadog/mobile-react-native-session-replay";
SessionReplay.enable({
  replaySampleRate: 20,
  imagePrivacyLevel: ImagePrivacyLevel.MASK_NONE, // expect: SR-003 code
});
