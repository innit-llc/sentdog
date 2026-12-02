declare const BRANCH_KEY: string;
(window as any).branch?.init(BRANCH_KEY); // expect-init: branch branch-web-init
