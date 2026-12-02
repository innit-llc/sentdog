type Command = (...args: unknown[]) => void;
type CommandQueue = Command & { exe?: Command; queue: unknown[][]; version: string };
const TAG = "k3v9w";

export function loadAds(target: Window & { twq?: CommandQueue } = window) {
  if (target.twq) return;
  const twq = ((...args: unknown[]) => {
    if (twq.exe) twq.exe(...args);
    else twq.queue.push(args);
  }) as CommandQueue;
  twq.version = "1.1";
  twq.queue = [];
  target.twq = twq;
  const tag = document.createElement("script");
  tag.async = true;
  tag.src = "https://static.ads-twitter.com/uwt.js";
  document.head.appendChild(tag);
  twq("config", TAG); // expect: AC-002 unresolved
}

loadAds();
