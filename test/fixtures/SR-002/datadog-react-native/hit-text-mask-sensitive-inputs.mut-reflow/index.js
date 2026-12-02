import { SessionReplay, TextAndInputPrivacyLevel } from "@datadog/mobile-react-native-session-replay";
SessionReplay.enable({
  replaySampleRate: 20,
  textAndInputPrivacyLevel: TextAndInputPrivacyLevel.MASK_SENSITIVE_INPUTS, // expect: SR-001 code expect: SR-002 code
});
