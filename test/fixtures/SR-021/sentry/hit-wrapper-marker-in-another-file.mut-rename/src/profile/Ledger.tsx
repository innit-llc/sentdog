import { Shielded } from "../ui/Shielded";

export function Ledger() {
  return (
    <Shielded> {/* expect: SR-021 unresolved */}
      <table>
        <tbody>
          <tr><td>amount</td></tr>
        </tbody>
      </table>
    </Shielded>
  );
}
