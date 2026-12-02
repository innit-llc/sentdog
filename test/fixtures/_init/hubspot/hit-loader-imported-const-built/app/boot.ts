import { SUPPORT_LOADER } from "./config";

const tag = document.createElement("script");
tag.src = SUPPORT_LOADER; // expect-init: hubspot hubspot-script
document.head.appendChild(tag);
