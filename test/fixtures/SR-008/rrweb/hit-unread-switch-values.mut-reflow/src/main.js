import { record } from "rrweb";
const events = [];
record({
  emit(event) {
    events.push(event);
  },
  blockSelector: "img, video",
  maskAllInputs: true,
  maskTextSelector: "*",
  recordCanvas: window.replayPrivacy.canvas, // expect: SR-008 unresolved
  inlineImages: window.replayPrivacy.images, // expect: SR-003 unresolved
});
