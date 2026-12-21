/** Session cookie. Not `__Host-` so local http://localhost can store it; Secure is set on https. */
export const SESSION_COOKIE = "bmp_session";

/** Magic links are single-use and short-lived. */
export const MAGIC_LINK_TTL_MS = 20 * 60 * 1000;

/** Absolute session lifetime. Sign-out deletes the row before this. */
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export const SESSION_MAX_AGE_SECONDS = SESSION_TTL_MS / 1000;

export const RATE_WINDOW_MS = 15 * 60 * 1000;

/** Per address, so one mailbox cannot request links without bound. */
export const MAGIC_LINK_EMAIL_LIMIT = 5;

/** Per IP, so one network cannot spray many addresses. */
export const MAGIC_LINK_IP_LIMIT = 30;

/** Per IP on the verify route. Tokens are 256-bit; this stops a flood. */
export const VERIFY_IP_LIMIT = 30;

export const MIN_AUTH_SECRET_LENGTH = 32;

export const PASSWORD_MIN_LENGTH = 12;

export const PASSWORD_MAX_LENGTH = 128;

/** Wrong passwords on one mailbox before the first lockout. */
export const PASSWORD_EMAIL_LIMIT = 5;

/** Wrong passwords from one IP before the first lockout. */
export const PASSWORD_IP_LIMIT = 20;

/** Saved passwords one IP may claim. Separate from the sign-in failure counter. */
export const CLAIM_IP_LIMIT = 5;

export const CLAIM_IP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** First lockout. Each later failure doubles this, up to the max. */
export const PASSWORD_LOCKOUT_BASE_MS = RATE_WINDOW_MS;

export const PASSWORD_LOCKOUT_MAX_MS = 24 * 60 * 60 * 1000;
