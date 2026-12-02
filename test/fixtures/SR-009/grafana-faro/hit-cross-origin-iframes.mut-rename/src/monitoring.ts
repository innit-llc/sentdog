import { getWebInstrumentations, initializeFaro as startObservability } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

startObservability({ url: "https://collector.example.com/collect/app-key-1", app: { name: "storefront" }, instrumentations: [...getWebInstrumentations(), new ReplayInstrumentation({ blockSelector: "img, video, picture", recordCrossOriginIframes: true })] }); // expect: SR-009 sdk-default
