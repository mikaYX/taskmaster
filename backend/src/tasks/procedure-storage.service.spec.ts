import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { getProcedureStorageDir } from '../config/app-paths';
import { ProcedureStorageService } from './procedure-storage.service';

describe('ProcedureStorageService', () => {
  const previousDataDir = process.env.TASKMASTER_DATA_DIR;
  let dataDir: string;
  let service: ProcedureStorageService;

  const content = (url: string) =>
    readFile(join(getProcedureStorageDir(), url.replace('local:', '')), 'utf8');

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'taskmaster-procedure-'));
    process.env.TASKMASTER_DATA_DIR = dataDir;
    service = new ProcedureStorageService();
  });

  afterAll(async () => {
    if (previousDataDir === undefined) delete process.env.TASKMASTER_DATA_DIR;
    else process.env.TASKMASTER_DATA_DIR = previousDataDir;
    await rm(dataDir, { recursive: true, force: true });
  });

  // The task still points at the old file until the database accepts the new one.
  it('leaves the previous file of a task intact when another is stored', async () => {
    const first = await service.storeProcedureFile(
      1,
      Buffer.from('v1'),
      '.pdf',
    );
    const second = await service.storeProcedureFile(
      1,
      Buffer.from('v2'),
      '.pdf',
    );

    expect(second).not.toBe(first);
    expect(await content(first)).toBe('v1');
    expect(await content(second)).toBe('v2');
  });

  it('removes every file of a task, and none of another', async () => {
    const own = await service.storeProcedureFile(2, Buffer.from('a'), '.pdf');
    const other = await service.storeProcedureFile(
      21,
      Buffer.from('b'),
      '.pdf',
    );

    await service.deleteProcedureFile(2);

    await expect(content(own)).rejects.toThrow();
    expect(await content(other)).toBe('b');
  });
});
