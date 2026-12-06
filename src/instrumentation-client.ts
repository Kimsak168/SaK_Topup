// Some browser extensions add this scan marker to server-rendered elements.
// Next runs synchronous client instrumentation after HTML loads and before
// hydration, so remove only the foreign marker rather than suppressing React's
// hydration warnings or changing application attributes.
for (const element of document.querySelectorAll("[bis_skin_checked]")) {
  element.removeAttribute("bis_skin_checked");
}
