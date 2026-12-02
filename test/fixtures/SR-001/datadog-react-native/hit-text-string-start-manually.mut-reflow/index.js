import { SessionReplay } from "@datadog/mobile-react-native-session-replay";
SessionReplay.enable({
  startRecordingImmediately: false,
  textAndInputPrivacyLevel: "MASK_ALL_INPUTS", // expect: SR-001 sdk-default
});
