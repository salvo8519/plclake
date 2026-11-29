/**
 * Password policy shared by the server (account creation and resets) and the console (form
 * validation and hints). Kept free of Node.js imports so the browser bundle can use it.
 */
export const MIN_USER_PASSWORD_LENGTH = 12;
