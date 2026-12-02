import { SessionReplay, SessionReplayPrivacy } from "@datadog/mobile-react-native-session-replay";
SessionReplay.enable({
  replaySampleRate: 20,
  defaultPrivacyLevel: SessionReplayPrivacy.MASK_USER_INPUT, // expect: SR-001 code expect: SR-003 code
});
