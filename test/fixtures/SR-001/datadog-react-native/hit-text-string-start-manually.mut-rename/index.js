import { SessionReplay as Rec } from "@datadog/mobile-react-native-session-replay";
Rec.enable({ startRecordingImmediately: false, textAndInputPrivacyLevel: "MASK_ALL_INPUTS" }); // expect: SR-001 sdk-default
