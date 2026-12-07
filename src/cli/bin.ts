// The bundle's entry point: binds the CLI to the real process. Nothing else lives here.
//
// The commands that read a target run in the scan worker (worker.ts), which is this same file started
// again as a worker thread; every other command runs here.

import { writeFileSync } from "node:fs";
import { main, mainWithRemote, type CliIo } from "./main.ts";
import { isScanWorker, runInWorker, runWorker, targetCommand } from "./worker.ts";

if (isScanWorker()) {
  runWorker();
} else {
  const argv = process.argv.slice(2);
  const io: CliIo = {
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    cwd: process.cwd(),
    env: process.env,
    stdoutIsTTY: process.stdout.isTTY === true,
    stderrIsTTY: process.stderr.isTTY === true,
    writeFile: (absPath, text) => {
      writeFileSync(absPath, text);
    },
    now: () => performance.now(),
  };
  const command = targetCommand(argv);
  if (command === null) {
    process.exitCode = main(argv, io);
  } else {
    runInWorker(new URL(import.meta.url), command, argv, {
      ...io,
      setExitCode: (code) => {
        process.exitCode = code;
      },
    }, () => mainWithRemote(argv, io));
  }
}
