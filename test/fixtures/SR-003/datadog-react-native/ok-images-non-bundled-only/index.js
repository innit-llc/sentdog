import { SessionReplay, ImagePrivacyLevel } from "@datadog/mobile-react-native-session-replay";
SessionReplay.enable({ imagePrivacyLevel: ImagePrivacyLevel.MASK_NON_BUNDLED_ONLY });
