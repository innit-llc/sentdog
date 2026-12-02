import { record } from "rrweb";
const events = [];
record({ emit(event) { events.push(event); }, blockSelector: "img, video", maskTextSelector: "*" }); // expect: SR-002 sdk-default
