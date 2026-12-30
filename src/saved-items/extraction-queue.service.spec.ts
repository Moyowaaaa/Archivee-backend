import { ExtractionQueueService, MAX_EXTRACTION_ATTEMPTS } from './extraction-queue.service.js';

function candidate(attempts: number) {
  return {
    id: 'item-1',
    userId: 'user-1',
    extractionStatus: 'PENDING',
    extractionAttempts: attempts,
    extractionNextAttemptAt: null,
  };
}

function setup(attempts: number, extract: () => Promise<void>, claimCount = 1) {
  const prisma = {
    savedItem: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValueOnce([candidate(attempts)]).mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: claimCount }),
    },
  };
  const metadata = { extract: vi.fn(extract) };
  return { prisma, metadata, queue: new ExtractionQueueService(prisma as never, metadata as never) };
}

const fail = async () => {
  throw new Error('Source returned HTTP 503');
};

describe('ExtractionQueueService', () => {
  it('schedules another attempt after a failure', async () => {
    const { queue, prisma } = setup(0, fail);
    await queue.drain();

    const outcome = prisma.savedItem.updateMany.mock.calls.at(-1)![0].data;
    expect(outcome.extractionStatus).toBe('PENDING');
    expect(outcome.extractionError).toBe('Source returned HTTP 503');
    expect(outcome.extractionNextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('marks the item failed after the last attempt', async () => {
    const { queue, prisma } = setup(MAX_EXTRACTION_ATTEMPTS - 1, fail);
    await queue.drain();

    const outcome = prisma.savedItem.updateMany.mock.calls.at(-1)![0].data;
    expect(outcome).toMatchObject({ extractionStatus: 'FAILED', extractionNextAttemptAt: null });
  });

  it('fails an item that keeps dying mid-run without running it again', async () => {
    const { queue, prisma, metadata } = setup(MAX_EXTRACTION_ATTEMPTS, fail);
    await queue.drain();

    expect(metadata.extract).not.toHaveBeenCalled();
    expect(prisma.savedItem.updateMany.mock.calls[0][0].data.extractionStatus).toBe('FAILED');
  });

  it('leaves an item alone when another worker claimed it first', async () => {
    const { queue, metadata } = setup(0, async () => undefined, 0);
    await queue.drain();

    expect(metadata.extract).not.toHaveBeenCalled();
  });
});
