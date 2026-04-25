// Entry point. Wired in index.html as a module so we get strict mode + future imports for free.
const status = document.getElementById("status");

function announce(message) {
  // Setting textContent on a polite live region triggers a screen-reader announcement
  // without moving focus. We'll use this throughout the app for non-blocking feedback.
  status.textContent = message;
}

// Confirm wiring: visible in DevTools console, silent for everyone else.
console.log("App ready.");
announce("Application loaded.");