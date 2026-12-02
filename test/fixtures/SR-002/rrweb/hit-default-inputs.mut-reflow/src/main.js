import {
  record,
} from "rrweb";

const events = [];

record({ // expect: SR-002 sdk-default
  emit(event) {
    events.push(event);
  }, blockSelector: "img, video",
  maskTextSelector: "*",
});
