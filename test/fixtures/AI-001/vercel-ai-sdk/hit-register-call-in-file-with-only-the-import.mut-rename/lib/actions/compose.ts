import { writersByKind } from '../registry';

export async function composeReport(topic: string) {
  return writersByKind.report.write(topic);
}
