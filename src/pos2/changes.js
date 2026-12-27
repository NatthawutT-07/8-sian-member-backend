import { EventEmitter } from 'node:events';
const emitters = new WeakMap();
export function billChanges(db) {
  if (!emitters.has(db)) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    emitters.set(db, emitter);
  }
  return emitters.get(db);
}
