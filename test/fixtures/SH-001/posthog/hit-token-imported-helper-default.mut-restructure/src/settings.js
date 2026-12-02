function rawSetting(name) {
  return import.meta.env[name];
}

export const readSetting = (name, fallback) => rawSetting(name) ?? fallback;
