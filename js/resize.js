(function () {
  const sizes = [
    ["email_cover", "Email Cover (800px x 400px)", 800, 400],
    ["email_220", "Email 220 (220px x 165px)", 220, 165],
    ["email_240", "Email 240 (240px x 180px)", 240, 180],
    ["email_330", "Email 330 (330px x 248px)", 330, 248],
    ["website", "Website News (800px x 600px)", 800, 600],
    [
      "website_contact_profile",
      "Website Contact Profile (300px x 265px)",
      300,
      265,
    ],
    ["website_case_study", "Website Case Study (512px x 512px)", 512, 512],
    ["instagram", "Instagram (1080 × 1350)", 1080, 1350],
    ["story", "Story (1080 × 1920)", 1080, 1920],
    ["press", "Press (Max 4000px wide)", 4000, null],
  ];
  document.addEventListener("app-shell-ready", () => {
    const $ = (id) => document.getElementById(id),
      form = $("uploadForm");
    if (!form) return;
    const file = $("imageInput"),
      name = $("fileName"),
      tbody = $("resultsTbody"),
      zipButton = $("zipButton"),
      submit = form.querySelector("[type=submit]"),
      status = $("resizeStatus");
    const drop = $("dropZone"),
      options = $("resizeOptions");
    let selected = null;
    function select(source) {
      if (busy) return;
      selected = source || null;
      name.value = selected
        ? selected.name.replace(/\.[^.]+$/, "") || "image"
        : "";
      $("selectedFile").textContent = selected ? selected.name : "";
      clear();
      status.textContent = selected ? "Ready to resize." : "Choose an image.";
    }
    file.addEventListener("change", () => select(file.files[0]));
    for (const event of ["dragover", "dragleave", "drop"]) {
      drop.addEventListener(event, (e) => {
        e.preventDefault();
        drop.classList.toggle("dragging", event === "dragover" && !busy);
        if (event !== "drop" || busy) return;
        if (e.dataTransfer.files.length !== 1) {
          status.textContent = "Drop one image at a time.";
          return;
        }
        file.value = "";
        select(e.dataTransfer.files[0]);
      });
    }
    let outputs = [],
      urls = [],
      busy = false,
      base = "";
    function clear() {
      urls.forEach(URL.revokeObjectURL);
      urls = [];
      outputs = [];
      tbody.replaceChildren();
      zipButton.disabled = true;
    }
    function setBusy(value) {
      busy = value;
      options.disabled = value;
      file.disabled = value;
      name.disabled = value;
      submit.disabled = value;
      zipButton.disabled = value || !outputs.length;
    }
    function append(row, text, label) {
      const td = document.createElement("td");
      td.dataset.label = label;
      if (typeof text === "string") td.textContent = text;
      else td.append(text);
      row.append(td);
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (busy) return;
      clear();
      if (!selected || !name.value.trim()) {
        status.textContent = "Choose an image and enter a filename.";
        return;
      }
      setBusy(true);
      base = Toolkit.safeName(name.value, "image");
      status.textContent = "Reading image…";
      let failed = 0;
      let worker = null;
      const waiting = new Map(),
        jobs = [];
      let workerError = null;
      function clean(blob, id) {
        if (!worker) return Promise.resolve(blob);
        if (workerError) return Promise.reject(workerError);
        return new Promise((resolve, reject) => {
          waiting.set(id, { resolve, reject });
          worker.postMessage({ id, blob });
        });
      }
      try {
        const img = await Toolkit.loadImage(selected);
        const subject = $("autoCrop").checked
          ? ResizeProcessing.findSubject(img)
          : null;
        if ($("stripMetadata").checked) {
          worker = new Worker("js/resize-clean-worker.js");
          worker.onmessage = ({ data }) => {
            const job = waiting.get(data.id);
            if (!job) return;
            waiting.delete(data.id);
            if (data.error) job.reject(new Error(data.error));
            else job.resolve(data.blob);
          };
          worker.onerror = worker.onmessageerror = () => {
            workerError = new Error(
              "The metadata worker could not process the export.",
            );
            for (const job of waiting.values()) job.reject(workerError);
            waiting.clear();
          };
        }
        const clipped = [];
        for (const [suffix, description, w, h] of sizes) {
          try {
            const canvas = document.createElement("canvas"),
              iw = img.naturalWidth,
              ih = img.naturalHeight;
            canvas.width = h ? w : Math.min(w, iw);
            canvas.height =
              h || Math.max(1, Math.round((ih * canvas.width) / iw));
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            const rect = h
              ? ResizeProcessing.cropRect(iw, ih, w / h, subject)
              : { x: 0, y: 0, width: iw, height: ih };
            if (rect.clipped) clipped.push(suffix);
            ctx.drawImage(
              img,
              rect.x,
              rect.y,
              rect.width,
              rect.height,
              0,
              0,
              canvas.width,
              canvas.height,
            );
            const encoded = await ResizeProcessing.encode(
              canvas,
              $("smartCompression").checked,
            );
            canvas.width = canvas.height = 1;
            jobs.push(
              clean(encoded, suffix)
                .then((blob) => {
                  const filename = base + "_" + suffix + ".jpg",
                    url = URL.createObjectURL(blob);
                  urls.push(url);
                  outputs.push({ blob, filename });
                  const tr = document.createElement("tr"),
                    preview = new Image(),
                    link = document.createElement("a");
                  preview.src = url;
                  preview.alt = "Preview of " + description;
                  preview.className = "results-image-preview";
                  link.href = url;
                  link.download = filename;
                  link.className = "downloadLink";
                  link.textContent = "Download";
                  append(tr, preview, "Image");
                  append(tr, description, "Description");
                  append(tr, filename, "File name");
                  append(
                    tr,
                    (blob.size / 1024).toFixed(2) + " KB",
                    "File size",
                  );
                  append(tr, link, "Download");
                  tbody.append(tr);
                })
                .catch((error) => {
                  failed++;
                  console.error(description, error);
                }),
            );
          } catch (e) {
            failed++;
            console.error("Could not resize " + suffix, e);
          }
        }
        await Promise.all(jobs);
        status.textContent =
          outputs.length +
          " of " +
          sizes.length +
          " images generated." +
          (failed ? " Some sizes could not be exported." : "") +
          (clipped.length
            ? " The detected subject is wider or taller than the available crop for " +
              clipped.join(", ") +
              ". Review those previews."
            : "");
      } catch (e) {
        status.textContent = e.message || "Image processing failed.";
      } finally {
        worker?.terminate();
        setBusy(false);
      }
    });
    zipButton.addEventListener("click", async () => {
      if (busy || !outputs.length) return;
      setBusy(true);
      try {
        if (typeof JSZip !== "function")
          throw new Error("ZIP library did not load.");
        const zip = new JSZip();
        for (const item of outputs) zip.file(item.filename, item.blob);
        Toolkit.downloadBlob(
          await zip.generateAsync({ type: "blob" }),
          base + "_resized_images.zip",
        );
        status.textContent = "ZIP download started.";
      } catch (e) {
        status.textContent = e.message;
      } finally {
        setBusy(false);
      }
    });
    [name, options].forEach((field) =>
      field.addEventListener("input", () => {
        if (!busy) {
          clear();
          status.textContent = "Generate images using the updated details.";
        }
      }),
    );
    clear();
  });
})();
