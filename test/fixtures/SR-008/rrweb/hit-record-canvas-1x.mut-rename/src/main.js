import { record as beginSession } from "rrweb";
const queue = [];
beginSession({ emit: (item) => queue.push(item), blockSelector: "img, video", maskAllInputs: true, maskTextSelector: "*", recordCanvas: true }); // expect: SR-008 sdk-default
