import { createGtag } from "vue-gtag";

const consentMode = "denied"; // expect: CN-001 code
export const analytics = createGtag({ tagId: "G-FIXTURE01", consentMode });
