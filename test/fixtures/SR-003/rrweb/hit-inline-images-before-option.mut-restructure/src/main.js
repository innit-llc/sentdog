import * as recorder from "rrweb";
const events = [];
const settings = {
  emit(event) { events.push(event); }, blockSelector: "img, video",
  maskAllInputs: true,
  maskTextSelector: "*",
  inlineImages: true, // expect: SR-003 unresolved
};
export function startRecording() {
  return recorder.record(settings);
}
startRecording();
