// Which OS the app runs on, for wording and window chrome.
export const IS_MAC = navigator.userAgent.includes("Mac");
export const IS_WINDOWS = navigator.userAgent.includes("Windows");

/** "Start at login" in each OS's own words. */
export const START_AT_LOGIN_LABEL = IS_WINDOWS
  ? "Start with Windows"
  : IS_MAC
    ? "Open at login"
    : "Start on login";
