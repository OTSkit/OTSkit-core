// Runs before every `npm pack` and `npm publish` ("prepack"). The manifest names each file of
// the package one by one, so nothing else can get in; npm, though, packs without complaint
// when one of them is missing. This is the check that it is there.
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const { files } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const missing = files.filter((path) => !existsSync(new URL(path, root)));
if (missing.length > 0) {
  console.error(`The package would be published without ${missing.join(', ')}. Run "npm run build" first.`);
  process.exit(1);
}
