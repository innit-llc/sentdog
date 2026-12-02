export function settingOr(key, otherwise) {
  const found = import.meta.env[key];
  return found === undefined || found === "" ? otherwise : found;
}
