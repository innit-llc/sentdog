import {
  record,
} from "@rrweb/record";

const events = [];

record({ // expect: SR-001 sdk-default
  emit(event) {
    events.push(event);
  }, blockSelector: "img, video",
  maskAllInputs: true,
});
