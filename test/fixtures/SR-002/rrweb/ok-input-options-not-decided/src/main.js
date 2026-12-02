import { record } from "rrweb";
const events = [];
record({ emit(event) { events.push(event); }, blockSelector: "img, video", maskTextSelector: "*", maskInputOptions: { password: true, email: true, text: true } });
