import LogRocket from "logrocket";
const appId = "fixture-org/fixture-app";
const domOptions = {
  textSanitizer: true,
  inputSanitizer: true,
  imageSanitizer: true,
};
const settings = {
  dom: domOptions,
  console: { isEnabled: false },
};
function startRecording() {
  LogRocket.init(appId, settings); // expect: SR-005 unresolved expect: SR-006 unresolved
}
startRecording();
