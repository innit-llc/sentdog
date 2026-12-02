import { record as beginSession } from "rrweb";
const queue = [];
beginSession({ emit: (item) => queue.push(item), blockSelector: "img, video", maskAllInputs: true, maskTextSelector: "*", inlineImages: true }); // expect: SR-003 unresolved
