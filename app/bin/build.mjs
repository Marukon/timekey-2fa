import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Keep optional decoders at predictable, flat URLs; ordinary UI modules stay in app.js.
const decoders = new Map([['./vendor/jsQR.cjs', 'jsQR'], ['./vendor/pbf.js', 'pbf']]);
await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: { app: 'src/app.js', ...Object.fromEntries([...decoders].map(([source, name]) => [name, 'src/' + source.slice(2)])) },
    outdir: '../public', bundle: true, minify: true, format: 'esm', target: 'es2022',
    plugins: [{ name: 'optional-decoders', setup(b) {
        b.onResolve({filter: /^\.\/vendor\//}, ({path, kind}) => {
            if (kind === 'dynamic-import' && decoders.has(path)) return { path: './' + decoders.get(path) + '.js', external: true };
        });
    }}]
});
