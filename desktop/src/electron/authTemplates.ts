export function renderAuthenticationErrorTemplate(): string {
  return `
      <html><body style="font-family:sans-serif;padding:40px;text-align:center;background:#17181a;color:#c4c5c6">
        <h2 style="color:#f0846f">&#10007; Authentication failed</h2>
        <p>Sign-in did not complete. Close this window and return to Dyno for details.</p>
      </body></html>`;
}
