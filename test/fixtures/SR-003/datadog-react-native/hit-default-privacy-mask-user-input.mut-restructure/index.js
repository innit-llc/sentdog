import { SessionReplay, SessionReplayPrivacy } from "@datadog/mobile-react-native-session-replay";
const level = SessionReplayPrivacy.MASK_USER_INPUT; // expect: SR-001 sdk-default expect: SR-003 sdk-default
const replayConfig = { defaultPrivacyLevel: level }; // no rate: 100 by default from 2.6.1
SessionReplay.enable(replayConfig);
