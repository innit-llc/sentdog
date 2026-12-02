import {
  record,
} from "rrweb";

const events = [];

record({
  emit(event) {
    events.push(event);
  }, blockSelector: "img, video",
  maskAllInputs: true,
  maskTextSelector: "*",
  recordCanvas: true, // expect: SR-008 sdk-default
});
