import "launchdarkly-react-client-sdk";

function LDProvider({ context, children }) {
  return <section data-plan={context.plan}>{children}</section>;
}

export function Root({ account, children }) {
  return (
    <LDProvider context={{ kind: "user", key: account.id, email: account.email }}>
      {children}
    </LDProvider>
  );
}
