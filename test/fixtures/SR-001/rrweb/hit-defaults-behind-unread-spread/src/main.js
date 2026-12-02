import { record } from "rrweb";
const events = [];
record({ emit(event) { events.push(event); }, ...window.replayPrivacy }); // expect: SR-001 unresolved expect: SR-002 unresolved expect: SR-003 unresolved
