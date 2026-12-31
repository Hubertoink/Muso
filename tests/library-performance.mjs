// Compare the two render paths without a GPU, music files or a running Tauri backend.
// Timings depend on display cadence and system load. Keep them out of pass/fail tests.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';

const covers = await Promise.all(['risograph', 'dither', 'futurism', 'nouveau', 'surreal', 'raytrace', 'bauhaus', 'ukiyoe']
  .map(name => readFile(new URL('../ui/style-previews/' + name + '.webp', import.meta.url))));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: {width:1320, height:840} });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {value:'Windows'});
    const albums = Array.from({length:1112}, (_, i) => ({
      id: i.toString(16).padStart(6, '0'), artist:'Test', title:'Record ' + i, art:true,
    }));
    localStorage.setItem('muso.libraryPosition', JSON.stringify({index:20, id:albums[20].id}));
    window.__TAURI__ = {
      core: {invoke: async command => {
        if (command === 'get_albums') return albums;
        if (command === 'get_folders') return ['test'];
        if (command === 'library_crates') return {active:null, lists:[]};
        if (command === 'genre_state') return {genres:[], albums:{}, suggestions:0};
        if (command === 'atmosphere_storage') return {folder:null, changed:[], conflicts:{}};
        if (command === 'local_volume') return 100;
      }},
      event: {listen: async () => {}},
      app: {getVersion: async () => 'test'},
      window: {getCurrentWindow: () => ({isFullscreen: async () => false})},
    };
  });
  await page.route('http://muso.localhost/thumb/*', route => {
    const id = parseInt(route.request().url().split('/').pop(), 16);
    return route.fulfill({body:covers[id % covers.length], contentType:'image/webp'});
  });
  await page.goto(new URL('../ui/index.html', import.meta.url).href);
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  const cdp = await page.context().newCDPSession(page);
  const results = [];
  for (let run = 1; run <= 3; run++) {
    for (const low of [false, true]) {
      await page.evaluate(async low => {
        if ($('lowGpu').checked !== low) $('lowGpu').click();
        state.pos = state.target = 20;
        render();
        updateCaption();
        await Promise.all([...crate.querySelectorAll('img')].map(img => img.decode()));
        if (crate.querySelectorAll('img').length !== pool.size) throw Error('Missing cover images');
        await new Promise(requestAnimationFrame);
      }, low);
      let rasterTasks = 0;
      const count = ({value}) => {
        for (const event of value) if (event.name === 'RasterTask') rasterTasks++;
      };
      cdp.on('Tracing.dataCollected', count);
      await cdp.send('Tracing.start', {
        categories:'devtools.timeline,disabled-by-default-devtools.timeline,cc', transferMode:'ReportEvents',
      });
      const metrics = await page.evaluate(async () => {
        const start = await new Promise(requestAnimationFrame);
        let end = start;
        // Same 15-album path over 90 frames regardless of machine speed.
        for (let frame = 1; frame <= 90; frame++) {
          state.pos = state.target = 20 + frame / 6;
          render();
          updateCaption();
          end = await new Promise(requestAnimationFrame);
        }
        return {sleeves:pool.size, meanFrameMs: Number(((end - start) / 90).toFixed(2))};
      });
      const done = once(cdp, 'Tracing.tracingComplete');
      await cdp.send('Tracing.end');
      await done;
      cdp.off('Tracing.dataCollected', count);
      results.push({run, mode:low ? 'Low GPU' : 'Standard', ...metrics, rasterTasks});
    }
  }
  console.table(results);
} finally {
  await browser.close();
}
