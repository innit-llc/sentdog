import LogRocket from "logrocket";
LogRocket.init(
  "fixture-org/fixture-app",
  {
    dom: {
      textSanitizer: false, // expect: SR-001 unresolved
      inputSanitizer: true,
      imageSanitizer: true,
    },
    network: { isEnabled: false },
    console: { isEnabled: false },
  },
);
