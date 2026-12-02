export async function shouldTrace(input: string): Promise<boolean> {
  if (input.startsWith("/trace")) {
    return true;
  }
  return false;
}
