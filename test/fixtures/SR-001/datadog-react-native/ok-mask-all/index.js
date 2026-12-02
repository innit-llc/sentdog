import { SessionReplay, TextAndInputPrivacyLevel, ImagePrivacyLevel, TouchPrivacyLevel } from "@datadog/mobile-react-native-session-replay";
SessionReplay.enable({ replaySampleRate: 100, textAndInputPrivacyLevel: TextAndInputPrivacyLevel.MASK_ALL, imagePrivacyLevel: ImagePrivacyLevel.MASK_ALL, touchPrivacyLevel: TouchPrivacyLevel.HIDE });
