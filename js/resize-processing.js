"use strict";
window.ResizeProcessing = (() => {
  function canvas(width, height) {
    const el = document.createElement("canvas");
    el.width = width;
    el.height = height;
    return el;
  }

  // On a varied background, accept a textured region only when it is
  // substantially stronger than the surrounding edges. Flat or uniformly
  // busy scenes are ambiguous and should keep their centre crop.
  function textureMask(pixels, w, h) {
    const energy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        for (let c = 0; c < 3; c++)
          energy[i] +=
            Math.abs(pixels[4 * (i + 1) + c] - pixels[4 * (i - 1) + c]) +
            Math.abs(pixels[4 * (i + w) + c] - pixels[4 * (i - w) + c]);
      }
    const ranked = energy.slice().sort();
    const cutoff = Math.max(110, ranked[Math.floor(ranked.length * 0.65)] * 3);
    const mask = new Uint8Array(w * h);
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        if (energy[i] <= cutoff) continue;
        for (let row = -2; row <= 2; row++)
          mask.fill(1, i + row * w - 2, i + row * w + 3);
      }
    return mask;
  }

  // Compare colours with the perimeter, then discard isolated specks.
  // Coordinates refer to the browser's oriented view of the source.
  function findSubject(image) {
    const scale = Math.min(
      1,
      120 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const w = Math.max(1, Math.round(image.naturalWidth * scale));
    const h = Math.max(1, Math.round(image.naturalHeight * scale));
    if (Math.min(w, h) < 6) return null;
    const ctx = canvas(w, h).getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const perimeter = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1)
          perimeter.push(4 * (y * w + x));
      }
    }
    // Cluster common edge colours; a subject touching one edge should not
    // become background simply because one border pixel matches it.
    const clusters = [];
    const distance = (i, c) => {
      const alpha = pixels[i + 3] / 255;
      return Math.max(
        Math.abs(alpha * pixels[i] - c[0]),
        Math.abs(alpha * pixels[i + 1] - c[1]),
        Math.abs(alpha * pixels[i + 2] - c[2]),
        Math.abs(pixels[i + 3] - c[3]),
      );
    };
    for (const i of perimeter) {
      const match = clusters.find((c) => distance(i, c) < 34);
      if (match) match[4]++;
      else {
        const a = pixels[i + 3] / 255;
        clusters.push([
          a * pixels[i],
          a * pixels[i + 1],
          a * pixels[i + 2],
          pixels[i + 3],
          1,
        ]);
      }
    }
    const palette = clusters.filter((c) => c[4] >= perimeter.length * 0.08);
    const simpleBackground =
      palette.reduce((n, c) => n + c[4], 0) >= perimeter.length * 0.55;
    const mask = simpleBackground
      ? Uint8Array.from({ length: w * h }, (_, i) =>
          palette.every((c) => distance(i * 4, c) > 42) ? 1 : 0,
        )
      : textureMask(pixels, w, h);
    const bounds = { left: w, right: 0, top: h, bottom: 0 };
    let total = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const queue = [i];
      mask[i] = 0;
      let left = w,
        right = 0,
        top = h,
        bottom = 0;
      for (let k = 0; k < queue.length; k++) {
        const p = queue[k],
          x = p % w,
          y = Math.floor(p / w);
        left = Math.min(left, x);
        right = Math.max(right, x + 1);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y + 1);
        for (const next of [
          x > 0 ? p - 1 : -1,
          x < w - 1 ? p + 1 : -1,
          p - w,
          p + w,
        ]) {
          if (mask[next]) {
            mask[next] = 0;
            queue.push(next);
          }
        }
      }
      if (queue.length < Math.max(4, w * h * 0.002)) continue;
      total += queue.length;
      bounds.left = Math.min(bounds.left, left);
      bounds.right = Math.max(bounds.right, right);
      bounds.top = Math.min(bounds.top, top);
      bounds.bottom = Math.max(bounds.bottom, bottom);
    }
    if (total < w * h * 0.01 || total > w * h * 0.7) return null;
    if (
      !simpleBackground &&
      ((bounds.right - bounds.left) * (bounds.bottom - bounds.top) >
        w * h * 0.5 ||
        total <
          (bounds.right - bounds.left) * (bounds.bottom - bounds.top) * 0.25)
    )
      return null;
    return {
      left: bounds.left / w,
      right: bounds.right / w,
      top: bounds.top / h,
      bottom: bounds.bottom / h,
    };
  }

  function cropRect(w, h, ratio, subject) {
    const width = Math.min(w, h * ratio),
      height = Math.min(h, w / ratio);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
    function axis(length, span, low, high, keepTop = false) {
      if (!subject) return (length - span) / 2;
      const margin = Math.max((high - low) * length * 0.1, span * 0.04);
      const start = Math.max(0, low * length - margin),
        end = Math.min(length, high * length + margin);
      // A wide crop can be much shorter than a standing subject. Preserve
      // the top of the subject with headroom before sacrificing lower detail.
      if (keepTop && end - start > span) {
        const headroom = Math.min(margin, span * 0.14);
        return clamp(low * length - headroom, 0, length - span);
      }
      return clamp((start + end - span) / 2, 0, length - span);
    }
    return {
      x: axis(w, width, subject?.left, subject?.right),
      y: axis(h, height, subject?.top, subject?.bottom, true),
      width,
      height,
      clipped:
        !!subject &&
        ((subject.right - subject.left) * w > width + 0.01 ||
          (subject.bottom - subject.top) * h > height + 0.01),
    };
  }

  // Compare full-resolution tiles across the image; shrinking the entire
  // image for comparison would hide fine text and compression blocks.
  function sample(image, w, h) {
    const tile = Math.min(48, w, h),
      side = 5;
    const ctx = canvas(side * tile, side * tile).getContext("2d", {
      willReadFrequently: true,
    });
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        ctx.drawImage(
          image,
          Math.round((x * (w - tile)) / (side - 1)),
          Math.round((y * (h - tile)) / (side - 1)),
          tile,
          tile,
          x * tile,
          y * tile,
          tile,
          tile,
        );
      }
    return ctx.getImageData(0, 0, tile * side, tile * side);
  }

  function acceptable(reference, candidate) {
    const a = reference.data,
      b = candidate.data;
    let sum = 0,
      large = 0;
    for (let y = 0; y < reference.height; y += 8)
      for (let x = 0; x < reference.width; x += 8) {
        let block = 0,
          count = 0;
        for (let j = y; j < Math.min(y + 8, reference.height); j++)
          for (let i = x; i < Math.min(x + 8, reference.width); i++) {
            const p = (j * reference.width + i) * 4;
            const error =
              0.25 * (a[p] - b[p]) ** 2 +
              0.5 * (a[p + 1] - b[p + 1]) ** 2 +
              0.25 * (a[p + 2] - b[p + 2]) ** 2;
            block += error;
            count++;
            if (error > 225) large++;
          }
        if (block / count > 68) return false;
        sum += block;
      }
    const pixels = a.length / 4;
    return sum / pixels < 17 && large / pixels < 0.008;
  }

  async function encode(surface, smart) {
    const baseline = await Toolkit.canvasBlob(surface, "image/jpeg", 0.9);
    if (!smart) return baseline;
    // Use the normal JPEG export as the reference, including unavoidable
    // browser chroma subsampling on colourful graphics.
    const refImage = await Toolkit.loadImage(baseline);
    const ref = sample(refImage, surface.width, surface.height);
    for (const quality of [0.66, 0.77, 0.85]) {
      const candidate = await Toolkit.canvasBlob(
        surface,
        "image/jpeg",
        quality,
      );
      if (candidate.size >= baseline.size * 0.98) continue;
      const decoded = await Toolkit.loadImage(candidate);
      if (acceptable(ref, sample(decoded, surface.width, surface.height)))
        return candidate;
    }
    return baseline;
  }
  return { findSubject, cropRect, encode };
})();
