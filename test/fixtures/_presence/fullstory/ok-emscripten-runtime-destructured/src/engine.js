export default function createModule() {
  return Promise.resolve({ FS: {}, MEMFS: {} });
}
