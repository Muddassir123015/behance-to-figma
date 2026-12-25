import { execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extDir = path.join(rootDir, 'extension');
const distDir = path.join(rootDir, 'dist');
const zipPath = path.join(distDir, 'casestudy-capture-chrome-extension.zip');

async function main() {
  await fs.mkdir(distDir, { recursive: true });
  await fs.rm(zipPath, { force: true });

  execSync(
    `zip -r -X "${zipPath}" . -x ".*" "__MACOSX/*" "*.DS_Store"`,
    { cwd: extDir, stdio: 'inherit' }
  );

  const stat = await fs.stat(zipPath);
  console.log(`Packaged Chrome Web Store ZIP: ${zipPath} (${stat.size} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
