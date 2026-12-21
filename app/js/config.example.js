/*
 * TEMPLATE. Copy this file to app/js/config.js and fill it in there.
 * config.js is git-ignored because the list URL carries the provider
 * username and password.
 *
 * Accepted formats for playlistUrl:
 *   http://host/get.php?username=USER&password=PASS&type=m3u_plus&output=m3u8
 *   xc://USER:PASS@host
 *   any .m3u / .m3u8 URL
 *
 * Leave it empty to be asked for the URL on the TV.
 *
 * remoteUrl (optional): the address of your own Mugar remote server (see remote/README.md), to choose each
 * TV's list from a phone. It is not a secret.
 */
window.MUGAR_CONFIG = {
  playlistUrl: '',
  remoteUrl: ''
};
