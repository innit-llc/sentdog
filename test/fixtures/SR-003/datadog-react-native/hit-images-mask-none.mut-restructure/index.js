import { SessionReplay, ImagePrivacyLevel } from "@datadog/mobile-react-native-session-replay";
const level = ImagePrivacyLevel.MASK_NONE; // expect: SR-003 sdk-default
const replayConfig = { imagePrivacyLevel: level }; // no rate: 100 by default from 2.6.1
SessionReplay.enable(replayConfig);
