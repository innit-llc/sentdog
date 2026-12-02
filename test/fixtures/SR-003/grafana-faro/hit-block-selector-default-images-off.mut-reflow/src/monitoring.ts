import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

initializeFaro({ url: "https://collector.example.com/collect/app-key-3", app: { name: "help-center" }, instrumentations: [...getWebInstrumentations(), new ReplayInstrumentation({ maskAllInputs: true, maskTextSelector: "*", inlineImages: false, recordCrossOriginIframes: false })] }); // expect: SR-003 sdk-default
