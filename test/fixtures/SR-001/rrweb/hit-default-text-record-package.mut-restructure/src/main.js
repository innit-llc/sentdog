import * as recorder from "@rrweb/record";
const events = [];
const settings = {
  emit(event) { events.push(event); }, blockSelector: "img, video",
  maskAllInputs: true,
};
export function startRecording() {
  return recorder.record(settings); // expect: SR-001 sdk-default
}
startRecording();
