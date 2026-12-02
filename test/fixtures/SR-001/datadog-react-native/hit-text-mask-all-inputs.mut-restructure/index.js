import { SessionReplay, TextAndInputPrivacyLevel } from "@datadog/mobile-react-native-session-replay";
const level = TextAndInputPrivacyLevel.MASK_ALL_INPUTS; // expect: SR-001 sdk-default
const replayConfig = { textAndInputPrivacyLevel: level }; // no rate: 100 by default from 2.6.1
SessionReplay.enable(replayConfig);
