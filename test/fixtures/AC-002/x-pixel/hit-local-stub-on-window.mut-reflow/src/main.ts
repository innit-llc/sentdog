type Command = (...args: unknown[]) => void;
type CommandQueue = Command & { exe?: Command; queue: unknown[][]; version: string };
export function startPixel(host: Window & { twq?: CommandQueue } = window) {
  if (host.twq) return;
  const twq = ((...args: unknown[]) => { twq.exe ? twq.exe(...args) : twq.queue.push(args); }) as CommandQueue;
  twq.version = "1.1"; twq.queue = []; host.twq = twq;
  const tag = document.createElement("script"); tag.async = true; tag.src = "https://static.ads-twitter.com/uwt.js"; document.head.appendChild(tag);
  twq("config", "k3v9w"); // expect: AC-002 unresolved
}
startPixel();
