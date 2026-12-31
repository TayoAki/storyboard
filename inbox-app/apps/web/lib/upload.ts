/** Send one file as the body of a request, with progress from 0 to 1. Browser only. Never throws. */
export type UploadReply<T> = { ok: true; data: T } | { ok: false; error: string };

export function uploadFile<T>(path: string, file: File, onProgress?: (share: number) => void): { done: Promise<UploadReply<T>>; cancel: () => void } {
  const request = new XMLHttpRequest();
  const done = new Promise<UploadReply<T>>((resolve) => {
    request.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded / event.total);
    request.onload = () => {
      let data: any = null;
      try {
        data = JSON.parse(request.responseText);
      } catch {
        // Not JSON: the status decides.
      }
      if (request.status >= 200 && request.status < 300 && data) resolve({ ok: true, data });
      else resolve({ ok: false, error: typeof data?.error === "string" ? data.error : `The upload failed (${request.status}).` });
    };
    request.onerror = () => resolve({ ok: false, error: "Could not reach the server. Check your connection and try again." });
    request.onabort = () => resolve({ ok: false, error: "Cancelled" });
    request.open("POST", path);
    request.setRequestHeader("content-type", file.type || "application/octet-stream");
    request.send(file);
  });
  return { done, cancel: () => request.abort() };
}
