import { createApp } from "vue";
import { createGtag } from "vue-gtag";
import App from "./App.vue";

const gtag = createGtag({ tagId: "G-FIXTURE01" }); // expect: CN-001 vendor-default
createApp(App).use(gtag).mount("#app");
