import { createApp } from "vue";
import { createGtag } from "vue-gtag";
import App from "./App.vue";
createApp(App).use(createGtag({ tagId: "G-FIXTURE01", consentMode: "denied" })).mount("#app"); // expect: CN-001 code
