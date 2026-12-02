import { SessionReplay } from "@datadog/mobile-react-native-session-replay";
const manual = { startRecordingImmediately: false };
SessionReplay.enable({ ...manual, textAndInputPrivacyLevel: "MASK_ALL_INPUTS" }); // expect: SR-001 sdk-default
