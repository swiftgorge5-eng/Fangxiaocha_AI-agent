import { build } from 'esbuild';
import { loadEnv } from 'vite';
import { copyFile } from 'node:fs/promises';

const env = loadEnv('production', process.cwd(), 'VITE_AMAP_');
const config = {BASE_URL:'./'};
for (const name of ['VITE_AMAP_KEY','VITE_AMAP_SECURITY']) {
  const value = env[name]?.trim();
  if (!/^[0-9a-f]{32}$/i.test(value || '')) throw new Error('请配置高德 Web 端 JS API 的 ' + name);
  config[name] = value;
}
const dest = process.argv[2];
await build({
  entryPoints:['android/map.js'], bundle:true, minify:true, target:'chrome105',
  outfile:dest+'/map.js', define:{'import.meta.env':JSON.stringify(config)}
});
await copyFile('android/map.html', dest+'/map.html');
