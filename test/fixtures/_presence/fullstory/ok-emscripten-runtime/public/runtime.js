// A compiled module's runtime: its file system object is also named FS, and its methods name it.
var Module = typeof Module != "undefined" ? Module : {};
var FS = {
  root: null,
  initialized: false,
  nodes: {},
  mkdir(path, mode) {
    return FS.mknod(path, (mode === undefined ? 511 : mode) | 16384, 0);
  },
  mknod(path, mode, dev) {
    FS.nodes[path] = { mode, dev };
    return FS.nodes[path];
  },
  writeFile(path, data) {
    FS.nodes[path] = { data };
  },
  stat(path) {
    return FS.nodes[path] || null;
  },
  init() {
    FS.initialized = true;
  },
  identify(path) {
    return FS.stat(path) !== null;
  },
};
function preRun() {
  if (!Module["noFSInit"] && !FS.initialized) FS.init();
  FS.identify("/tmp");
}
preRun();
