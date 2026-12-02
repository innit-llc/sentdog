import * as recorder from "rrweb";
const events = [];
const settings = {
  emit(event) { events.push(event); }, blockSelector: "img, video",
  maskAllInputs: true,
  maskTextSelector: "*",
  recordCrossOriginIframes: true, // expect: SR-009 sdk-default
};
export function startRecording() {
  return recorder.record(settings);
}
startRecording();
