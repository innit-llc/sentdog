import { createGtag } from "vue-gtag";

const options = { tagId: "G-FIXTURE01" };
export const analytics = createGtag(options); // expect: CN-001 vendor-default
