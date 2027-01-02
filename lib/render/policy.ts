/** What a page may load while a browser films it: only the files beside it and what is written into it. Without this a
 *  page could call any address the computer can reach. Every filmed page starts with it. */
export const FILM_POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; form-action 'none'; base-uri 'none'">`;
