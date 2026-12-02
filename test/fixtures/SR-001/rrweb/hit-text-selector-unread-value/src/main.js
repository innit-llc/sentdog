import { record } from "rrweb";
const events = [];
record({ emit(event) { events.push(event); }, blockSelector: "img, video", maskTextSelector: window.replayPrivacy.text, maskAllInputs: true }); // expect: SR-001 unresolved
