import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isWatch = process.argv.includes('--watch');
const distDir = path.join(__dirname, 'dist');

async function buildUiHtml() {
  const [template, css, result] = await Promise.all([
    fs.readFile(path.join(__dirname, 'src/ui/ui.html'), 'utf8'),
    fs.readFile(path.join(__dirname, 'src/ui/styles.css'), 'utf8'),
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src/ui/ui.ts')],
      bundle: true,
      format: 'iife',
      target: 'es2020',
      minify: !isWatch,
      sourcemap: isWatch ? 'inline' : false,
      write: false,
      logLevel: 'info',
    }),
  ]);

  const bundledJs = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = template
    .replace('<!-- INLINE_CSS -->', () => `<style>\n${css}\n</style>`)
    .replace('<!-- INLINE_JS -->', () => `<script>\n${bundledJs}\n</script>`);

  await fs.mkdir(distDir, { recursive: true });
  await fs.writeFile(path.join(distDir, 'ui.html'), html, 'utf8');
}

const codeBuildOptions = {
  entryPoints: [path.join(__dirname, 'src/plugin/code.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2017',
  minify: !isWatch,
  sourcemap: isWatch ? 'inline' : false,
  outfile: path.join(distDir, 'code.js'),
  logLevel: 'info',
};

async function main() {
  await fs.mkdir(distDir, { recursive: true });

  if (isWatch) {
    const codeCtx = await esbuild.context(codeBuildOptions);
    await codeCtx.watch();
    await buildUiHtml();
    console.log('[watch] Built dist/code.js and dist/ui.html. Watching for changes...');

    const uiDir = path.join(__dirname, 'src/ui');
    const sharedDir = path.join(__dirname, 'src/shared');
    let timer = null;
    const scheduleUiRebuild = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          await buildUiHtml();
          console.log('[watch] Rebuilt dist/ui.html');
        } catch (err) {
          console.error('[watch] UI build error:', err);
        }
      }, 120);
    };

    const nativeFs = await import('node:fs');
    nativeFs.watch(uiDir, { recursive: true }, scheduleUiRebuild);
    nativeFs.watch(sharedDir, { recursive: true }, scheduleUiRebuild);
  } else {
    await Promise.all([esbuild.build(codeBuildOptions), buildUiHtml()]);
    console.log('Built dist/code.js and dist/ui.html');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
