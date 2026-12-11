"use strict";
importScripts("media-metadata.js");

self.onmessage = async ({ data: { id, blob } }) => {
  try {
    const result = MediaMetadata.jpeg(new Uint8Array(await blob.arrayBuffer()));
    MediaMetadata.checkProvenance(result.bytes);
    self.postMessage({
      id,
      blob: new Blob([result.bytes], { type: "image/jpeg" }),
    });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
