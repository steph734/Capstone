// "Is this failure just a missing connection?" Used by screens that save offline when the
// network is down, but still show the server's own message for a real refusal (400, 403, 409 ...).
//   * fetch() itself throws a TypeError when the server cannot be reached
//   * authFetch/apiPost turn a refusal into an Error, which is NOT a TypeError
// A refusal is never queued: the user must see it now.
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false
export const isConnectionError = (err) => err instanceof TypeError || (isOffline() && !(err && err.status))
