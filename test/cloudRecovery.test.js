const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');
const { CloudClient } = require('../src/lib/cloudClient');

test('重試暫時斷線，撤銷才要求配對，新碼登入後恢復連線', { timeout:10000 }, async t => {
  const server = new WebSocketServer({ host:'127.0.0.1', port:0 });
  const client = new CloudClient();
  t.after(() => {
    client.disconnect();
    for (const ws of server.clients) ws.terminate();
    server.close();
  });
  await once(server, 'listening');
  const url = 'ws://127.0.0.1:' + server.address().port;
  let n = 0;
  server.on('connection', ws => ws.once('message', raw => {
    if (++n === 1) return ws.close(1013, 'temporarily unavailable');
    const { desktopToken } = JSON.parse(String(raw));
    ws.send(JSON.stringify({ type:desktopToken === 'new' ? 'auth.ok' : 'auth.fail' }));
  }));
  const rejected = once(client, 'authFail');
  client.connect({ url, desktopToken:'old' });
  await rejected;
  assert.equal(n, 2);
  assert.equal(client.getStatus().pairingRejected, true);
  assert.equal(client.getStatus().reconnectAttempt, 1);
  assert.equal(client.isConnected(), false);
  const accepted = once(client, 'authed');
  client.connect({ url, desktopToken:'new' });
  await accepted;
  assert.equal(client.getStatus().pairingRejected, false);
  assert.equal(client.getStatus().reconnectAttempt, 0);
  assert.equal(client.isConnected(), true);
});
