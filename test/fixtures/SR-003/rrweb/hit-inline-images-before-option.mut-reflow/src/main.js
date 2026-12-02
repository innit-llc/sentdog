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
  inlineImages: true, // expect: SR-003 unresolved
});
