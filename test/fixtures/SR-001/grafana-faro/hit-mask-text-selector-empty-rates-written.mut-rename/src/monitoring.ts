import { getWebInstrumentations, initializeFaro as startObservability } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

startObservability({ url: "https://collector.example.com/collect/app-key-1", app: { name: "storefront" }, sessionTracking: { samplingRate: 1 }, instrumentations: [...getWebInstrumentations(), new ReplayInstrumentation({ blockSelector: "img, video, picture", samplingRate: 0.5, maskTextSelector: "" })] }); // expect: SR-001 code
