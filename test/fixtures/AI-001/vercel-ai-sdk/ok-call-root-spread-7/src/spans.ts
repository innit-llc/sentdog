export function spanSettings(name: string): Record<string, unknown> {
  return JSON.parse(process.env.SPAN_SETTINGS ?? "{}")[name] ?? {};
}
