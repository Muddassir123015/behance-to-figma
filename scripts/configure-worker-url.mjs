import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function main() {
  const rawUrl = process.argv[2];
  if (!rawUrl) {
    console.error('Usage: npm run configure -- https://your-worker.workers.dev');
    process.exit(1);
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    console.error(`Invalid URL: ${rawUrl}`);
    process.exit(1);
  }

  if (parsed.protocol !== 'https:') {
    console.error('Production Worker URL must use https://');
    process.exit(1);
  }

  const origin = parsed.origin;

  // 1. Update src/shared/config.ts
  const configTsPath = path.join(rootDir, 'src/shared/config.ts');
  const configTs = await fs.readFile(configTsPath, 'utf8');
  await fs.writeFile(
    configTsPath,
    configTs.replace(
      /export const DEFAULT_WORKER_URL = ['"][^'"]+['"];/,
      `export const DEFAULT_WORKER_URL = '${origin}';`
    ),
    'utf8'
  );

  // 2. Update manifest.json and manifest.dev.json
  for (const manifestName of ['manifest.json', 'manifest.dev.json']) {
    const manifestPath = path.join(rootDir, manifestName);
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    const domains = Array.isArray(manifest.networkAccess?.allowedDomains)
      ? manifest.networkAccess.allowedDomains
      : [];
    const filtered = domains.filter((d) => !d.includes('.workers.dev'));
    manifest.networkAccess.allowedDomains = [origin, ...filtered];
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  // 3. Update extension/config.js and extension/manifest.json
  const extConfigPath = path.join(rootDir, 'extension/config.js');
  await fs.writeFile(
    extConfigPath,
    `export const DEFAULT_WORKER_URL = '${origin}';\n`,
    'utf8'
  );
  const extManifestPath = path.join(rootDir, 'extension/manifest.json');
  const extManifest = JSON.parse(await fs.readFile(extManifestPath, 'utf8'));
  extManifest.host_permissions = [`${origin}/*`];
  await fs.writeFile(extManifestPath, JSON.stringify(extManifest, null, 2) + '\n', 'utf8');

  // 4. Update src/shared/bookmarklet.ts default URLs
  const bmPath = path.join(rootDir, 'src/shared/bookmarklet.ts');
  const bm = await fs.readFile(bmPath, 'utf8');
  await fs.writeFile(
    bmPath,
    bm.replace(/https:\/\/[a-z0-9.-]+\.workers\.dev/gi, origin),
    'utf8'
  );

  // 5. Update src/ui/ui.html default URLs
  const htmlPath = path.join(rootDir, 'src/ui/ui.html');
  const html = await fs.readFile(htmlPath, 'utf8');
  await fs.writeFile(
    htmlPath,
    html.replace(/https:\/\/[a-z0-9.-]+\.workers\.dev/gi, origin),
    'utf8'
  );

  console.log(`Configured Worker URL to ${origin}. Rebuilding plugin...`);
  execSync('npm run build', { cwd: rootDir, stdio: 'inherit' });
  console.log('Done! Ready to upload manifest.json to Figma Community.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
