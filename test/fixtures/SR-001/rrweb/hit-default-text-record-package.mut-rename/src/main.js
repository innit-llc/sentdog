import { record as beginSession } from "@rrweb/record";
const queue = [];
beginSession({ emit: (item) => queue.push(item), blockSelector: "img, video", maskAllInputs: true }); // expect: SR-001 sdk-default
