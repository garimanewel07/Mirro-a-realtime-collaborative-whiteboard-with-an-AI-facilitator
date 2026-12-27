// Builds the binary WebSocket messages (the standard y-websocket protocol,
// plus our own EVENT type for small JSON notifications).
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';

export const SYNC = 0;
export const AWARENESS = 1;
export const EVENT = 10;

function build(type, write) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, type);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

export const updateMessage = (update) => build(SYNC, (e) => syncProtocol.writeUpdate(e, update));
export const askForMissingMessage = (doc) => build(SYNC, (e) => syncProtocol.writeSyncStep1(e, doc));
export const missingChangesMessage = (doc, stateVector) =>
  build(SYNC, (e) => syncProtocol.writeSyncStep2(e, doc, stateVector));
export const awarenessMessage = (data) => build(AWARENESS, (e) => encoding.writeVarUint8Array(e, data));
export const eventMessage = (event) => build(EVENT, (e) => encoding.writeVarString(e, JSON.stringify(event)));

export function send(socket, message) {
  if (socket.readyState === socket.OPEN) socket.send(message);
}
