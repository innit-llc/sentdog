import { record } from "rrweb";
const events = [];
record({ emit(event) { events.push(event); }, maskAllInputs: true, maskTextSelector: "*" }); // expect: SR-003 sdk-default
