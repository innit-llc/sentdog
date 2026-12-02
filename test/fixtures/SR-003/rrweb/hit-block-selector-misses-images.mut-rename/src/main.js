import { record as startCapture } from "rrweb";
const queue = [];
startCapture({ emit: (e) => queue.push(e), maskAllInputs: true, maskTextSelector: "*", blockSelector: "[data-hidden]" }); // expect: SR-003 sdk-default
