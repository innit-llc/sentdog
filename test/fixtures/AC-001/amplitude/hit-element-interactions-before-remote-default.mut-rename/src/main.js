import * as product from "@amplitude/analytics-browser";
product.init("another-key", { autocapture: { elementInteractions: true } }); // expect: AC-001 code
