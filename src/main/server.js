// server.js — 本机桥：给 WPS 加载项 POST 事件用（127.0.0.1 only）
'use strict';

const http = require('http');

function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

/**
 * @param {object} opts
 * @param {number} opts.port        起始端口
 * @param {() => object} opts.status 返回当前状态（/ping 用）
 * @param {(evt: object) => void} opts.onEvent
 * @param {(msg: string) => void} opts.log
 */
function createBridge(opts) {
  const { port, status, onEvent, log } = opts;
  const state = { port: 0, server: null };

  const handler = (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch (e) { return json(res, 400, { ok: false }); }

    if (req.method === 'GET' && (url.pathname === '/ping' || url.pathname === '/')) {
      return json(res, 200, Object.assign({ ok: true, app: 'wps-teleprompter', port: state.port }, status()));
    }

    // JSONP：WPS 加载项是 file:// 页面，XHR 会被 CEF 的跨源策略挡掉；
    // <script> 与 <img> 不受 CORS 限制，所以给加载项留这两条无 CORS 通道。
    if (req.method === 'GET' && url.pathname === '/ping.js') {
      const cb = (url.searchParams.get('cb') || '__tpPong').replace(/[^\w$.]/g, '');
      const body = Buffer.from(`${cb}(${JSON.stringify(Object.assign({ ok: true, app: 'wps-teleprompter', port: state.port }, status()))});`, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
      return res.end(body);
    }

    // 1x1 透明 GIF，用于图片信标回执
    if (req.method === 'GET' && url.pathname === '/px.gif') {
      const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
      res.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': gif.length, 'Cache-Control': 'no-store' });
      return res.end(gif);
    }

    if (req.method === 'GET' && url.pathname === '/slide') {
      const i = parseInt(url.searchParams.get('i') || '0', 10);
      const total = parseInt(url.searchParams.get('total') || '0', 10);
      const ss = url.searchParams.get('ss');
      try {
        if (ss === '1') onEvent({ type: 'start', total });
        if (ss === '0') onEvent({ type: 'end' });
        onEvent({ type: 'slide', index: i, total });
      } catch (e) { /* ignore */ }
      return json(res, 200, { ok: true });
    }

    // 事件信标：GET /event?j=<urlencoded json>
    if (req.method === 'GET' && url.pathname === '/event') {
      const raw = url.searchParams.get('j') || '';
      let evt = {};
      try { evt = JSON.parse(raw || '{}'); } catch (e) { return json(res, 400, { ok: false, error: 'bad json' }); }
      try { onEvent(evt); } catch (e) { log('[bridge] onEvent error: ' + e.message); }
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/event') {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > 1 << 20) { req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        let evt = {};
        try { evt = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return json(res, 400, { ok: false, error: 'bad json' }); }
        try { onEvent(evt); } catch (e) { log('[bridge] onEvent error: ' + e.message); }
        json(res, 200, { ok: true });
      });
      return;
    }

    json(res, 404, { ok: false, error: 'not found' });
  };

  function listen(startPort, attempt = 0) {
    return new Promise((resolve, reject) => {
      const p = startPort + attempt;
      const srv = http.createServer(handler);
      srv.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && attempt < 20) {
          resolve(listen(startPort, attempt + 1));
        } else {
          reject(err);
        }
      });
      srv.listen(p, '127.0.0.1', () => {
        state.port = p;
        state.server = srv;
        log('[bridge] listening on 127.0.0.1:' + p);
        resolve(p);
      });
    });
  }

  return {
    start: () => listen(port),
    get port() { return state.port; },
    close() { try { state.server && state.server.close(); } catch (e) { /* ignore */ } }
  };
}

module.exports = { createBridge };
