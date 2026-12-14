// Draws public/og.jpg and the icons with the app's own fog: npm run images
// Needs Chrome or Edge. Set CHROME to its path if it isn't found.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const browser = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
if (!browser) throw new Error('No Chrome found. Set CHROME to its path.');

let finish;
const images = new Promise((resolve) => { finish = resolve; });

const server = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 5199 },
  plugins: [{
    name: 'save-images',
    configureServer({ middlewares }) {
      middlewares.use('/save', (request, response) => {
        const chunks = [];
        request.on('data', (chunk) => chunks.push(chunk));
        request.on('end', () => {
          response.end();
          finish(JSON.parse(Buffer.concat(chunks).toString()));
        });
      });
    },
  }],
});
await server.listen();

const profile = mkdtempSync(join(tmpdir(), 'misted-'));
const chrome = spawn(browser, [
  '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--enable-unsafe-swiftshader',
  `${server.resolvedUrls.local[0]}scripts/still.html`,
], { stdio: 'ignore' });
const timeout = setTimeout(() => finish({ error: 'Timed out' }), 60_000);

const { error, ...files } = await images;
clearTimeout(timeout);
const closed = new Promise((resolve) => chrome.once('exit', resolve));
chrome.kill();
await closed;
await server.close();
rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
if (error) throw new Error(error);

for (const [name, url] of Object.entries(files)) {
  const data = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  writeFileSync(new URL(`../public/${name}`, import.meta.url), data);
  console.log(`public/${name}  ${(data.length / 1024).toFixed(0)} kB`);
}
