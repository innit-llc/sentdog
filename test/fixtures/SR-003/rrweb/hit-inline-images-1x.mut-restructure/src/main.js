import * as recorder from "rrweb";
const events = [];
const settings = {
  emit(event) { events.push(event); },
  maskAllInputs: true,
  maskTextSelector: "*",
  inlineImages: true, // expect: SR-003 sdk-default
};
export function startRecording() {
  return recorder.record(settings);
}
startRecording();
