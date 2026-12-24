import * as tls from "node:tls";

type CertificateApi = Pick<typeof tls, "getCACertificates" | "setDefaultCACertificates">;

/**
 * Makes HTTPS from the main process trust the operating system's root certificates as well as Node's bundled ones.
 *
 * Node trusts only its bundled roots, while Chromium and Windows trust the system store. Antivirus and corporate
 * proxies (Kaspersky, Zscaler, Netskope) re-sign HTTPS with a root they install in Windows, so MSAL sign-in failed
 * with "network_error: Network request failed" even though browsers worked. Returns whether system roots were added.
 */
export function trustSystemCertificates(api: CertificateApi = tls): boolean {
  try {
    const system = api.getCACertificates("system");
    if (system.length === 0) return false;
    // "default" already includes the bundled roots and any NODE_EXTRA_CA_CERTS.
    api.setDefaultCACertificates([...new Set([...api.getCACertificates("default"), ...system])]);
    return true;
  } catch (err) {
    console.error("Failed to trust system certificates:", err);
    return false;
  }
}
