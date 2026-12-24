/**
 * The Windows app ID (Application User Model ID). The installer labels the Start Menu shortcut with `appId` from
 * electron-builder.json, and Windows shows a notification only when the app that sends it has the same ID.
 * It must equal that `appId` (a test checks this). It keeps the old "Power Tools" name: the installer and the
 * updater also use it to find an existing install, so renaming it would install Dyno a second time.
 */
export const APP_USER_MODEL_ID = "com.abdalla-nagy.power-tools";
