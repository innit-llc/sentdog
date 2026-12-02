import { recordSignup } from "../../../server/telemetry";
export async function POST() {
  await recordSignup();
  return new Response(null, { status: 204 });
}
