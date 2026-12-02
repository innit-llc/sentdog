import { record as beginSession } from "rrweb";
const queue = [];
beginSession({ emit: (item) => queue.push(item), blockSelector: "img, video", maskAllInputs: true, maskTextSelector: "*", recordCrossOriginIframes: true }); // expect: SR-009 sdk-default
