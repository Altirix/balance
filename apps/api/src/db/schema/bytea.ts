import { customType } from 'drizzle-orm/pg-core';

/** Postgres `bytea` as a `Uint8Array` (node-postgres returns a `Buffer`, PGlite a `Uint8Array`). */
export const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType() {
    return 'bytea';
  },
  toDriver(value) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  },
  fromDriver(value) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  },
});
