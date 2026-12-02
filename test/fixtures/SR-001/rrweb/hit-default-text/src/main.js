import { record } from "rrweb";
const events = [];
record({ emit(event) { events.push(event); }, blockSelector: "img, video", maskAllInputs: true }); // expect: SR-001 sdk-default
