export const dataCollection = {
  cookies: false,
  httpHeaders: {
    request: { deny: ["authorization"] },
    response: { deny: ["set-cookie"] },
  },
};
