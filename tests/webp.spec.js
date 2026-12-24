const { test, expect } = require('@playwright/test');
const { readFile } = require('node:fs/promises');
const JSZip = require('jszip');

async function download(page, button) {
  const pending = page.waitForEvent('download');
  await button.click();
  const file = await pending;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

for (const resize of [true, false]) {
  const app = resize ? 'resize' : 'media-stripper';
  test(app + ' converts WebP for individual and ZIP downloads', async ({page}) => {
    await page.goto('/' + app + '.html');
    const webp = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      canvas.getContext('2d').fillRect(16, 16, 32, 32);
      return canvas.toDataURL('image/webp').split(',')[1];
    });
    const input = page.locator(resize ? '#imageInput' : '#vs-file-input');
    await expect(input).toHaveAttribute('accept', /\.webp/);
    await input.setInputFiles({name:'Photo.WEBP', mimeType:'image/webp', buffer:Buffer.from(webp,'base64')});
    await (resize ? page.getByRole('button',{name:'Resize all'}) : page.locator('#vs-clean-button')).click();
    const single = await download(page, page.locator(resize ? 'a[download="Photo_story.jpg"]' : '#vs-results-list button').first());
    const signature = resize ? 'ffd8ff' : '89504e470d0a1a0a';
    const corner = await page.evaluate(async bytes => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))]));
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(img,0,0);
      return Array.from(ctx.getImageData(0,0,1,1).data);
    },single.bytes.toString('base64'));
    expect(corner).toEqual(resize ? [255,255,255,255] : [0,0,0,0]);
    const archive = await download(page,page.locator(resize ? '#zipButton' : '#vs-zip-button'));
    const zip = await JSZip.loadAsync(archive.bytes);
    expect(Object.keys(zip.files)).toHaveLength(resize ? 10 : 1);
    for (const entry of Object.values(zip.files)) {
      expect(entry.name.endsWith(resize ? '.jpg' : '.png')).toBe(true);
      const bytes = await entry.async('nodebuffer');
      expect(bytes.subarray(0,signature.length/2).toString('hex')).toBe(signature);
    }
    expect(single.bytes.equals(await zip.file(single.name).async('nodebuffer'))).toBe(true);
  });
}
