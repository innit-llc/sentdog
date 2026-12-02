// Runs after the runtime script, where FS is that runtime's global.
FS.mkdir("log");
FS.writeFile("start", "1");
FS.stat("init");
if (!FS.initialized) FS.init();
