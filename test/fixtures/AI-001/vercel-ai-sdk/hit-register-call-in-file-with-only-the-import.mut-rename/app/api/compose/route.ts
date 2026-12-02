import { composeReport } from '../../../lib/actions/compose';

export async function POST(req: Request) {
  const input = await req.json();
  return Response.json({ text: await composeReport(String(input.topic)) });
}
