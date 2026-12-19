/** Bytes of a file the member picked. Uses `arrayBuffer` and falls back to a `FileReader`. */
export function readFileBytes(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const { result } = reader;
      if (result instanceof ArrayBuffer) resolve(new Uint8Array(result));
      else reject(new Error('The file could not be read'));
    };
    reader.onerror = () => reject(new Error('The file could not be read'));
    reader.readAsArrayBuffer(file);
  });
}
