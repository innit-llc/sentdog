import Records from "td-js-sdk";
export const recorder = new Records({
  database: "site",
  writeKey: import.meta.env.VITE_RECORDS_KEY,
  startInSignedMode: true, // expect: ER-001 code
});
