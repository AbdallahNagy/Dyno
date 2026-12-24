export type ConnectionFormData = {
  crmType: "online" | "onpremise";
  authMode: "ad" | "ifd";
  serverUrl: string;
  username: string;
  password: string;
  domain: string;
};

export type ConnectionFormErrors = Partial<Record<"serverUrl" | "username" | "password" | "domain", string>>;

/** Required fields that are still empty, by field. Online connections need only the server URL. */
export function validateConnectionForm(form: ConnectionFormData): ConnectionFormErrors {
  const errors: ConnectionFormErrors = {};
  if (!form.serverUrl.trim()) errors.serverUrl = "Enter the server URL.";
  if (form.crmType === "online") return errors;

  const username = form.username.trim();
  if (!username) errors.username = "Enter the username or email.";
  // Not trimmed: a password may be made of spaces.
  if (!form.password) errors.password = "Enter the password.";
  // The sidecar uses the domain only for a username that does not already carry one.
  if (username && !/[\\@]/.test(username) && !form.domain.trim()) {
    errors.domain = "Enter the domain, or sign in as DOMAIN\\user or user@domain.";
  }
  return errors;
}
