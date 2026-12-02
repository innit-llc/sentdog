export async function tracingWanted(message: string): Promise<boolean> {
  if (message.startsWith("/trace")) {
    return true;
  }
  return false;
}
