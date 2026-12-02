import LogRocket from "logrocket";
const appId = "fixture-org/fixture-app";
const domOptions = {
  textSanitizer: false, // expect: SR-001 unresolved
  inputSanitizer: true,
  imageSanitizer: true,
};
const settings = {
  dom: domOptions,
  network: { isEnabled: false },
  console: { isEnabled: false },
};
function startRecording() {
  LogRocket.init(appId, settings);
}
startRecording();
