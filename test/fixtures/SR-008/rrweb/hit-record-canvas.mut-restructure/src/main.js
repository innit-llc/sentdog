import * as recorder from "rrweb";
const events = [];
const settings = {
  emit(event) { events.push(event); }, blockSelector: "img, video",
  maskAllInputs: true,
  maskTextSelector: "*",
  recordCanvas: true, // expect: SR-008 sdk-default
};
export const stop = recorder.record(settings);
