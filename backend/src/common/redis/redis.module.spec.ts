import Redis from 'ioredis';
import { createServer, type Server } from 'node:net';
import { REDIS_OPTIONS } from './redis.module';

/** A Redis that answers every command, for as long as it is up. */
const startServer = (port = 0) =>
  new Promise<Server>((resolve) => {
    const server = createServer((socket) => {
      socket.on('error', () => undefined);
      socket.on('data', () => socket.write('+OK\r\n'));
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
const portOf = (server: Server) => (server.address() as { port: number }).port;

describe('Redis connection', () => {
  let redis: Redis | undefined;
  afterEach(() => redis?.disconnect());

  const connect = (port: number) => {
    redis = new Redis(port, '127.0.0.1', {
      ...REDIS_OPTIONS,
      enableReadyCheck: false,
    });
    redis.on('error', () => undefined);
    return redis;
  };

  it('gives a command up quickly when the server is down', async () => {
    const server = await startServer();
    const port = portOf(server);
    await new Promise((resolve) => server.close(resolve));

    const startedAt = Date.now();
    await expect(connect(port).get('key')).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(4_000);
  });

  it('answers again once the server is back, without a restart', async () => {
    const server = await startServer();
    const port = portOf(server);
    await new Promise((resolve) => server.close(resolve));
    const client = connect(port);
    await expect(client.get('key')).rejects.toThrow();

    const again = await startServer(port);
    await expect(client.get('key')).resolves.toBe('OK');
    client.disconnect();
    await new Promise((resolve) => again.close(resolve));
  });
});
