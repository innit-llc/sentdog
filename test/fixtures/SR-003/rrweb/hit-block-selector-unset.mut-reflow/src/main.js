import { record } from "rrweb";

const events = [];

record({ // expect: SR-003 sdk-default
  emit(event) {
    events.push(event);
  },
  maskAllInputs: true,
  maskTextSelector: "*",
});
