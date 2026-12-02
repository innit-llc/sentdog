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
  recordCrossOriginIframes: true, // expect: SR-009 sdk-default
});
