const { test, expect } = require("@playwright/test");

test("dropped WebP populates an editable name and keeps the off-centre subject in Story", async ({
  page,
}) => {
  await page.goto("/resize.html");
  for (const label of [
    "Strip metadata",
    "Auto-crop to subject",
    "Smart compression",
  ]) {
    await expect(page.getByLabel(label, { exact: true })).toBeChecked();
  }
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 600;
    canvas.height = 400;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 600, 400);
    ctx.fillStyle = "red";
    ctx.fillRect(470, 120, 80, 160);
    const webp = await Toolkit.canvasBlob(canvas, "image/webp");
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File([webp], "College portrait.v2.webp", { type: webp.type }),
    );
    document
      .querySelector("#dropZone")
      .dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer }));
  });
  await expect(page.locator("#fileName")).toHaveValue("College portrait.v2");
  await page.locator("#fileName").fill("Open day");
  const generate = page.getByRole("button", { name: "Resize all" });
  const story = page.locator('a[download="Open-day_story.jpg"]');
  const inspect = (link) =>
    link.evaluate(async (el) => {
      const blob = await (await fetch(el.href)).blob();
      const image = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(
        image,
        Math.floor(image.width / 2),
        Math.floor(image.height / 2),
        1,
        1,
        0,
        0,
        1,
        1,
      );
      return [
        image.width,
        image.height,
        blob.type,
        ctx.getImageData(0, 0, 1, 1).data[1],
      ];
    });
  await generate.click();
  await expect(page.locator("#zipButton")).toBeEnabled();
  const [w, h, type, green] = await inspect(story);
  expect([w, h, type]).toEqual([1080, 1920, "image/jpeg"]);
  expect(green).toBeLessThan(15);
  expect(
    (await inspect(page.locator('a[download="Open-day_instagram.jpg"]'))).slice(
      0,
      2,
    ),
  ).toEqual([1080, 1350]);
  for (const id of ["autoCrop", "smartCompression", "stripMetadata"])
    await page.locator("#" + id).uncheck();
  await expect(story).toHaveCount(0);
  await generate.click();
  await expect(page.locator("#zipButton")).toBeEnabled();
  expect((await inspect(story))[3]).toBeGreaterThan(245);
});

test("blank scenes centre and every crop remains inside the source", async ({
  page,
}) => {
  await page.goto("/resize.html");
  const result = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    const image = await Toolkit.loadImage(await Toolkit.canvasBlob(c));
    const subject = ResizeProcessing.findSubject(image);
    const centre = ResizeProcessing.cropRect(900, 600, 1, subject);
    const edge = ResizeProcessing.cropRect(900, 600, 1, {
      left: 0.89,
      right: 1,
      top: 0.1,
      bottom: 0.9,
    });
    const impossible = ResizeProcessing.cropRect(900, 600, 0.5, {
      left: 0,
      right: 1,
      top: 0,
      bottom: 1,
    });
    return [subject, centre.x, edge.x + edge.width, impossible.clipped];
  });
  expect(result).toEqual([null, 150, 900, true]);
});

test("landscape crops keep headroom when a standing subject cannot fit", async ({ page }) => {
  await page.goto("/resize.html");
  const crops = await page.evaluate(() => {
    const subject = { left: 0.15, right: 0.88, top: 0.09, bottom: 0.97 };
    return [2, 4 / 3, 1].map(ratio =>
      ResizeProcessing.cropRect(1600, 2000, ratio, subject)
    );
  });
  for (const crop of crops) {
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeLessThanOrEqual(180 - 0.05 * crop.height);
    expect(crop.y + crop.height).toBeLessThanOrEqual(2000);
  }
});
