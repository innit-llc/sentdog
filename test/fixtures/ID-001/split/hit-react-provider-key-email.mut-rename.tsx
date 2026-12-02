import { SplitFactoryProvider as Toggles } from "@splitsoftware/splitio-react";

export function Wrap({ member, children }) {
  return (
    <Toggles config={{ core: { authorizationKey: "fixture-browser-key", key: member.email } }}> {/* expect: ID-001 unresolved */}
      {children}
    </Toggles>
  );
}
