export function Charges(props: { rows: { id: string; amount: string }[] }) {
  return (
    <table className="billing">
      <tbody>
        {props.rows.map((r) => (
          <tr key={r.id}>
            <td>{r.amount}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
