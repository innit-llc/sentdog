import { record as beginSession } from "rrweb";
const queue = [];
beginSession({ emit: (item) => queue.push(item), blockSelector: "img, video", maskTextSelector: "*" }); // expect: SR-002 sdk-default
