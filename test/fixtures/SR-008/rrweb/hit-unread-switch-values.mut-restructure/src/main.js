import { record } from "rrweb";
const events = [];
const privacy = { blockSelector: "img, video", maskAllInputs: true, maskTextSelector: "*" };
function capture(flags) {
  return record({
    ...privacy,
    emit(event) { events.push(event); },
    inlineImages: flags.images, // expect: SR-003 unresolved
    recordCanvas: flags.canvas, // expect: SR-008 unresolved
  });
}
capture(window.replayPrivacy);
