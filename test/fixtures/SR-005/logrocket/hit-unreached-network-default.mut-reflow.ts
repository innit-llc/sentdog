import LogRocket from "logrocket";
LogRocket.init( // expect: SR-005 unresolved expect: SR-006 unresolved
  "fixture-org/fixture-app",
  {
    dom: {
      textSanitizer: true,
      inputSanitizer: true,
      imageSanitizer: true,
    },
    console: { isEnabled: false },
  },
);
