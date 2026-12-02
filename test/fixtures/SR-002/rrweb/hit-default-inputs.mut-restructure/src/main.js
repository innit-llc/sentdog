import * as recorder from "rrweb";
const events = [];
const settings = {
  emit(event) { events.push(event); }, blockSelector: "img, video",
  maskTextSelector: "*",
};
export const stop = recorder.record(settings); // expect: SR-002 sdk-default
