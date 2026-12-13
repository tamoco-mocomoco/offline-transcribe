// サイドパネルの JS を、transformers.js (Cohere Transcribe 2 対応の PR 版) と onnxruntime-web ごと 1 つにまとめる
//   node scripts/build.mjs <transformers.js のソース (packages/transformers)> <node_modules>
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const [TJS, NM] = process.argv.slice(2).map((p) => path.resolve(p));
const { build } = await import(path.join(NM, 'esbuild/lib/main.js'));
const P = path.join(TJS, 'scripts/build/plugins');
const { ignoreModulesPlugin } = await import(path.join(P, 'ignoreModulesPlugin.mjs'));
const { stripNodePrefixPlugin } = await import(path.join(P, 'stripNodePrefixPlugin.mjs'));
const { externalNodeBuiltinsPlugin } = await import(path.join(P, 'externalNodeBuiltinsPlugin.mjs'));
const ORT = path.join(NM, 'onnxruntime-web/dist/ort.webgpu.bundle.min.mjs');

await build({
  entryPoints: [path.join(HERE, '../src/sidepanel.js')],
  outfile: path.join(HERE, '../extension/sidepanel.js'),
  bundle: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'],
  minify: false, sourcemap: false, logLevel: 'warning', legalComments: 'eof',
  nodePaths: [NM],
  alias: {
    '@huggingface/transformers': path.join(TJS, 'src/transformers.js'),
    'onnxruntime-web/webgpu': ORT,
    'onnxruntime-common': ORT,
  },
  plugins: [
    ignoreModulesPlugin(['./onnx-node.js', 'sharp', 'fs', 'path', 'url', 'stream', 'stream/promises']),
    stripNodePrefixPlugin(),
    externalNodeBuiltinsPlugin(),
  ],
  logOverride: { 'empty-import-meta': 'silent' },
});
console.log('built extension/sidepanel.js');
