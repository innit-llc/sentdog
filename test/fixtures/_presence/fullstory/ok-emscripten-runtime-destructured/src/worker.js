// The compiled module hands back its file system object under the same name.
import createModule from "./engine.js";

export async function loadDictionary(words) {
  const { FS, MEMFS } = await createModule();
  FS.mkdir("/dictionaries");
  FS.mount(MEMFS, {}, "/dictionaries");
  FS.writeFile("/dictionaries/index.dic", words.join("\n"));
  FS.identify("/dictionaries");
  return FS;
}
