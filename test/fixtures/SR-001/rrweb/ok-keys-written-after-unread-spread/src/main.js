import { record } from "rrweb";
const events = [];
record({ emit(event) { events.push(event); }, ...window.replayPrivacy, blockSelector: "img, video", maskAllInputs: true, maskTextSelector: "*" });
