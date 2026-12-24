const { test, expect } = require('@playwright/test');

test('Music Visualiser exports a portrait MP4 and invalidates it after edits', async ({page}) => {
  test.setTimeout(90000);
  await page.goto('/music-visualiser.html');
  await page.locator('#artist').fill('Test artist');
  await page.locator('#song').fill('Test title');
  await page.locator('#safe').check();
  await expect(page.locator('#guide')).toBeVisible();

  // One second of silence, mono PCM16 at 8 kHz.
  const wav = Buffer.alloc(16044);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length-8,4);
  wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);
  wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);
  wav.writeUInt32LE(16000,28);
  wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);
  wav.write('data',36);
  wav.writeUInt32LE(16000,40);
  await page.locator('#source').setInputFiles({name:'silent.wav',mimeType:'audio/wav',buffer:wav});
  await expect(page.locator('#render')).toBeEnabled({timeout:30000});
  const download = page.waitForEvent('download');
  await page.locator('#render').click();
  await expect(page.locator('#save')).toBeVisible({timeout:30000});
  expect((await download).suggestedFilename()).toBe('Test artist - Test title.mp4');
  const metadata = await page.locator('#save').evaluate(link => new Promise((resolve,reject) => {
    const video = document.createElement('video');
    video.onloadedmetadata = () => resolve([video.videoWidth,video.videoHeight,video.duration]);
    video.onerror = () => reject(Error('Invalid video'));
    video.src = link.href;
  }));
  expect(metadata.slice(0,2)).toEqual([720,1280]);
  expect(metadata[2]).toBeCloseTo(1,1);
  await page.locator('#song').fill('Updated');
  await expect(page.locator('#save')).toBeHidden();
});
