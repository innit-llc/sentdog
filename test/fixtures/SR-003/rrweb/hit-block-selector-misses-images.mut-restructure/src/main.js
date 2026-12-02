import * as recorder from "rrweb";
const BLOCKED = ".private-banner, .chat-panel"; // expect: SR-003 sdk-default
const events = [];
const settings = { emit(event) { events.push(event); }, maskAllInputs: true, maskTextSelector: "*", blockSelector: BLOCKED };
export const stop = recorder.record(settings);
