import * as recorder from "rrweb";
const events = [];
const textSelector = document.body.getAttribute("data-mask"); // expect: SR-001 unresolved
const settings = { emit(event) { events.push(event); }, blockSelector: "img, video", maskAllInputs: true, maskTextSelector: textSelector };
export const stop = recorder.record(settings);
