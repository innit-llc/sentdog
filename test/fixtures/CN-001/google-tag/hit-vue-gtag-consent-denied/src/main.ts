import { createApp } from "vue";
import { createGtag } from "vue-gtag";
import App from "./App.vue";

const gtag = createGtag({
  tagId: "G-FIXTURE01",
  consentMode: "denied", // expect: CN-001 code
});
createApp(App).use(gtag).mount("#app");
