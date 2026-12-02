import { createApp } from "vue";
import { createGtag } from "vue-gtag";
import App from "./App.vue";
createApp(App).use(createGtag({ // expect: CN-001 vendor-default
  tagId: "G-FIXTURE01",
})).mount("#app");
