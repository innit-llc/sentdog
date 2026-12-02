import { SessionReplay, SessionReplayPrivacy } from "@datadog/mobile-react-native-session-replay";
SessionReplay.enable({ defaultPrivacyLevel: SessionReplayPrivacy.MASK });
