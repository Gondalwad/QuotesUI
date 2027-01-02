// Runs after ng build (npm run build). Checks the prerendered quotes page and
// prepares the files for Azure Static Web Apps.
import { copyFile, readFile } from 'node:fs/promises';

const site = new URL('../dist/quote-ui/browser/', import.meta.url);
const EXPECTED_QUOTES = 10;

// If the API fails during the build, Angular saves the error message into the
// page and still reports success. Stop here, so that page is never deployed.
const html = await readFile(new URL('quotes/index.html', site), 'utf8');
const found = html.match(/class="quote__text"/g)?.length ?? 0;
if (found !== EXPECTED_QUOTES) {
  console.error(
    `The prerendered /quotes page has ${found} quotes instead of ${EXPECTED_QUOTES}. Is the API running?`,
  );
  process.exit(1);
}

// Every other address starts as an empty page that Angular fills in the
// browser. Angular calls it index.csr.html; Azure needs an index.html.
await copyFile(new URL('index.csr.html', site), new URL('index.html', site));
console.log(`Prerendered /quotes with ${found} quotes.`);
