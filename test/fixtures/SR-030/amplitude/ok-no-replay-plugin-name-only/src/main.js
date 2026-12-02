import * as amplitude from "@amplitude/analytics-react-native";
export function start(appKey, userId) {
  return amplitude.init(appKey, userId, {}).promise;
}
