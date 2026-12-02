export function onFormShown(formId: string): void {
  window._mfq = window._mfq || [];
  window._mfq.push(["formSubmit", formId]);
}
