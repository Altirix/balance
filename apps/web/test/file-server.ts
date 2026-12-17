import type { DownloadFn, UploadFn } from '../src/api/attachments';
import { ApiError } from '../src/api/client';

/*
 * Mock the attachments client with it (no app module is imported here, so the mock has no cycle):
 *   vi.mock('../src/api/attachments', () => import('./file-server').then((m) => m.fileServer.api));
 */

/**
 * The file store of the server, behind the attachments client of the app (the network edge).
 * It keeps what was uploaded, serves it back, and can be out of reach or refuse.
 */
class FakeFileServer {
  /** Files on the server, by attachment ID. */
  readonly files = new Map<string, Blob>();
  /** Attachment IDs uploaded and downloaded, in order. */
  readonly uploads: string[] = [];
  readonly downloads: string[] = [];
  private refusals: ApiError[] = [];
  private reachable = true;

  reset(): void {
    this.files.clear();
    this.uploads.length = 0;
    this.downloads.length = 0;
    this.refusals = [];
    this.reachable = true;
  }

  /** The server cannot be reached (every request fails as a network error). */
  outOfReach(): void {
    this.reachable = false;
  }

  /** The next upload is refused with this error. */
  refusesNextUpload(error: ApiError): void {
    this.refusals.push(error);
  }

  /** A file another device uploaded. */
  holds(attachmentId: string, file: Blob): void {
    this.files.set(attachmentId, file);
  }

  readonly api: { uploadAttachment: UploadFn; downloadAttachment: DownloadFn } = {
    uploadAttachment: (input) => {
      if (!this.reachable) return Promise.reject(new ApiError('network', 0, 'network'));
      const refusal = this.refusals.shift();
      if (refusal !== undefined) return Promise.reject(refusal);
      this.uploads.push(input.attachmentId);
      this.files.set(input.attachmentId, input.blob);
      return Promise.resolve();
    },
    downloadAttachment: (_groupId, attachmentId) => {
      if (!this.reachable) return Promise.reject(new ApiError('network', 0, 'network'));
      this.downloads.push(attachmentId);
      const file = this.files.get(attachmentId);
      return file === undefined
        ? Promise.reject(new ApiError('http', 404, 'not_found'))
        : Promise.resolve(file);
    },
  };
}

export const fileServer = new FakeFileServer();
