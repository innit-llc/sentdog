import { useEffect } from "react";

export function SupportChat({ portalId }: { portalId: string }) {
  useEffect(() => {
    if (document.getElementById("hs-script-loader")) return;
    const script = document.createElement("script");
    script.id = "hs-script-loader";
    script.async = true;
    script.src = `//js.hs-scripts.com/${portalId}.js`; // expect-init: hubspot hubspot-script
    document.body.appendChild(script);
  }, [portalId]);
  return null;
}
