export function UsageBeacon({ beaconScript, websiteKey }: { beaconScript: string; websiteKey: string }) {
  return <script defer src={beaconScript} data-website-id={websiteKey} data-auto-track="false" />; // expect-init: umami umami-script-tag
}
