/**
 * Web: `/` while signed out shows the login screen itself. Not a `<Redirect href="/login">`: right
 * after sign-out that redirect runs before `(auth)` is unlocked, is dropped, and the page stays blank.
 */
export { default } from './login';
