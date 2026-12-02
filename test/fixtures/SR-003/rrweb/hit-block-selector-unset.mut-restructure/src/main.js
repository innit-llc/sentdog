import * as recorder from "@rrweb/record";
const events = [];
const settings = { emit(event) { events.push(event); }, maskAllInputs: true, maskTextSelector: "*", blockClass: "no-record" };
export const stop = recorder.record(settings); // expect: SR-003 sdk-default
