// Acesso ao /metrics: cada caso sobe o servidor com o seu próprio ambiente.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const withServer = async (env, run) => {
  const port = await freePort();
  const inherited = { ...process.env };
  delete inherited.METRICS_TOKEN;

  const server = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...inherited, PORT: String(port), NODE_ENV: 'test', ...env }
  });

  try {
    await new Promise((resolve, reject) => {
      server.stdout.on('data', (chunk) => {
        if (String(chunk).includes('server running')) resolve();
      });
      server.on('exit', () => reject(new Error('Servidor não subiu')));
    });

    await run((headers) => fetch(`http://localhost:${port}/metrics`, { headers }));
  } finally {
    server.kill();
  }
};

describe('métricas', () => {
  test('com token definido, só responde a quem manda o token certo', () =>
    withServer({ METRICS_TOKEN: 'token-de-teste' }, async (getMetrics) => {
      assert.equal((await getMetrics()).status, 401);
      assert.equal((await getMetrics({ Authorization: 'Bearer errado' })).status, 401);

      const res = await getMetrics({ Authorization: 'Bearer token-de-teste' });
      assert.equal(res.status, 200);
      assert.match(await res.text(), /planning_rooms/);
    }));

  test('sem token fica aberto no desenvolvimento', () =>
    withServer({}, async (getMetrics) => {
      assert.equal((await getMetrics()).status, 200);
    }));

  test('sem token fica desligado em produção', () =>
    withServer({ NODE_ENV: 'production' }, async (getMetrics) => {
      assert.equal((await getMetrics()).status, 404);
    }));
});
