import { injectScript } from "./script";

type Command = (...args: unknown[]) => void;
type CommandQueue = Command & { exe?: Command; queue: unknown[][]; version: string };

function startPixel(id: string) {
  const host = window as Window & { twq?: CommandQueue };
  if (host.twq) return;
  const twq = function (...args: unknown[]) {
    if (twq.exe) twq.exe(...args);
    else twq.queue.push(args);
  } as CommandQueue;
  twq.version = "1.1";
  twq.queue = [];
  host.twq = twq;
  injectScript("https://static.ads-twitter.com/uwt.js");
  twq("config", id); // expect: AC-002 unresolved
}

startPixel("k3v9w");
