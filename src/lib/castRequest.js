'use strict';

const { randomUUID } = require('node:crypto');

function castRequest(cloud, allowed, signal) {
  return data => new Promise((resolve, reject) => {
    const id = randomUUID();
    const finish = (err, result) => {
      clearTimeout(timer);
      cloud.off('message', receive);
      cloud.off('status', check);
      signal.removeEventListener('abort', cancel);
      if (err) reject(Error(err));
      else resolve(result);
    };
    const cancel = () => finish('已停止賽評');
    const check = () => { if (!allowed()) cancel(); };
    const receive = msg => {
      if (msg.type !== 'short.cast.result' || msg.id !== id) return;
      if (!allowed()) return cancel();
      finish(msg.error, msg);
    };
    const timer = setTimeout(() => finish('賽評逾時，請稍後再試'), 60000);
    cloud.on('message', receive);
    cloud.on('status', check);
    signal.addEventListener('abort', cancel, { once:true });
    if (signal.aborted || !allowed() || !cloud.send({ ...data, id, type:'short.cast' })) cancel();
  });
}

module.exports = { castRequest };
