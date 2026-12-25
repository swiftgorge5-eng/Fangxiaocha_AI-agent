import http from 'node:http';
import {Readable} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import worker from './worker.mjs';

export function start({ key, database, port = 8765, host = '127.0.0.1' }) {
  if (typeof key !== 'string' || !key.trim()) throw new Error('Missing DEEPSEEK_API_KEY');
  const db = new DatabaseSync(database);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS daily_usage (
      day INTEGER NOT NULL, client TEXT NOT NULL,
      used INTEGER NOT NULL CHECK(used BETWEEN 0 AND 50), PRIMARY KEY(day,client));`);
  const DB = {prepare(sql) {return {bind(...args) {
    const stmt = db.prepare(sql);
    return {first: async()=>stmt.get(...args), run: async()=>stmt.run(...args)};
  }}}};
  const env = {DEEPSEEK_API_KEY:key,DB};
  const ctx = {waitUntil(p) {void Promise.resolve(p).catch(()=>{});}};
  const server = http.createServer(async (incoming, outgoing)=>{
    const abort = new AbortController();
    outgoing.on('close',()=>{if (!outgoing.writableEnded) abort.abort();});
    try {
      const url = new URL(incoming.url, 'http://127.0.0.1');
      // Prevent proxy-style absolute URLs, preserve exact route paths.
      if (!incoming.url.startsWith('/') || incoming.url.startsWith('//') || url.origin !== 'http://127.0.0.1') {
        outgoing.writeHead(400,{'Content-Type':'application/json'}).end('{"code":"INVALID_REQUEST"}');
        return;
      }
      const method = incoming.method;
      const hasBody = method !== 'GET' && method !== 'HEAD';
      const limit = url.pathname === '/api/assistant' ? 32768 : 12*1024*1024;
      if ((hasBody && Number(incoming.headers['content-length'])>limit)) {
        outgoing.writeHead(413,{'Content-Type':'application/json','Connection':'close'}).end('{"code":"PAYLOAD_TOO_LARGE"}');
        return;
      }
      const request = new Request(url, {
        method, headers: incoming.headers, signal: abort.signal,
        ...(hasBody ? {body:Readable.toWeb(incoming), duplex:'half'} : {})
      });
      const reply = await worker.fetch(request,env,ctx);
      if (outgoing.destroyed) return;
      outgoing.writeHead(reply.status,Object.fromEntries(reply.headers));
      outgoing.end(Buffer.from(await reply.arrayBuffer()));
    } catch {
      if (!outgoing.destroyed && !outgoing.headersSent) outgoing.writeHead(503,{'Content-Type':'application/json'}).end('{"code":"SERVICE_UNAVAILABLE"}');
      else if (!outgoing.destroyed) outgoing.end();
    }
  });
  server.requestTimeout=130000;
  server.headersTimeout=15000;
  server.on('close',()=>db.close());
  server.listen(port,host);
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server=start({key:process.env.DEEPSEEK_API_KEY,database:process.env.FXC_DATABASE || '/var/lib/fangxiaocha/quota.sqlite',port:Number(process.env.FXC_PORT || 8765)});
  server.on('listening',()=>console.log('Fangxiaocha backend listening on loopback'));
  const stop=()=>server.close(()=>process.exit(0));
  process.on('SIGTERM', stop);process.on('SIGINT',stop);
}
