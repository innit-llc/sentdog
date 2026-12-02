export function readSetting(name, fallback) {
  const value = import.meta.env[name];
  return value === undefined || value === "" ? fallback : value;
}
