// A suppression comment where nothing is reported: it changes nothing and is not listed.
export function AccountCard({ holder }) {
  return (
    <section>
      {/* sentdog-ignore SR-032 -- the card shows the signed-in user their own name */}
      <p className="ph-sensitive">{holder}</p>
    </section>
  );
}
