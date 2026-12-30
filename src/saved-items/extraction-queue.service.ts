import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../database/prisma.service.js';
import { ExtractionStatus, Prisma } from '../generated/prisma/client.js';
import { MetadataExtractionService } from './metadata-extraction.service.js';

export const MAX_EXTRACTION_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [30_000, 120_000];
/** A claim older than this is assumed to belong to a process that died. */
const LEASE_MS = 2 * 60_000;
const POLL_MS = 5_000;
const BATCH_SIZE = 3;

const CANDIDATE = {
  id: true,
  userId: true,
  extractionStatus: true,
  extractionAttempts: true,
  extractionNextAttemptAt: true,
} satisfies Prisma.SavedItemSelect;

type Candidate = Prisma.SavedItemGetPayload<{ select: typeof CANDIDATE }>;

/**
 * Extraction queue kept in the saved_items table, so pending work survives a
 * restart. Rows are claimed with a compare-and-set update, which keeps two API
 * instances from running the same item.
 */
@Injectable()
export class ExtractionQueueService {
  private readonly logger = new Logger(ExtractionQueueService.name);
  private draining = false;
  private again = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly metadata: MetadataExtractionService,
  ) {}

  /** Start on due work now without making the caller wait for it. */
  kick(): void {
    void this.drain().catch((error: unknown) => {
      this.logger.error('Extraction queue failed', error instanceof Error ? error.stack : String(error));
    });
  }

  @Interval(POLL_MS)
  poll(): void {
    this.kick();
  }

  /** Give an item a fresh set of attempts. */
  async requeue(id: string): Promise<void> {
    await this.prisma.savedItem.updateMany({
      where: { id },
      data: {
        extractionStatus: ExtractionStatus.PENDING,
        extractionAttempts: 0,
        extractionNextAttemptAt: null,
        extractionError: null,
      },
    });
    this.kick();
  }

  /** A retry requested by the user: one attempt, finished before returning. */
  async runNow(userId: string, id: string): Promise<void> {
    const item = await this.prisma.savedItem.findFirst({ where: { id, userId }, select: CANDIDATE });
    if (!item) return;
    const claimed = await this.claim(item, MAX_EXTRACTION_ATTEMPTS);
    if (claimed) await this.run(claimed);
  }

  async drain(): Promise<void> {
    if (this.draining) {
      this.again = true;
      return;
    }
    this.draining = true;
    try {
      do {
        this.again = false;
        let batch = await this.claimDue();
        while (batch.length) {
          await Promise.all(batch.map((item) => this.run(item)));
          batch = await this.claimDue();
        }
      } while (this.again);
    } finally {
      this.draining = false;
    }
  }

  private async claimDue(): Promise<Candidate[]> {
    const due = await this.prisma.savedItem.findMany({
      where: {
        deletedAt: null,
        extractionStatus: { in: [ExtractionStatus.PENDING, ExtractionStatus.EXTRACTING] },
        OR: [{ extractionNextAttemptAt: null }, { extractionNextAttemptAt: { lte: new Date() } }],
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
      select: CANDIDATE,
    });

    const claimed: Candidate[] = [];
    for (const item of due) {
      // An item whose every attempt took the process down must not loop forever.
      if (item.extractionAttempts >= MAX_EXTRACTION_ATTEMPTS) {
        await this.prisma.savedItem.updateMany({
          where: { id: item.id, extractionAttempts: item.extractionAttempts },
          data: {
            extractionStatus: ExtractionStatus.FAILED,
            extractionNextAttemptAt: null,
            extractionError: 'Extraction did not finish',
          },
        });
        continue;
      }
      const next = await this.claim(item, item.extractionAttempts + 1);
      if (next) claimed.push(next);
    }
    return claimed;
  }

  private async claim(item: Candidate, attempts: number): Promise<Candidate | null> {
    const { count } = await this.prisma.savedItem.updateMany({
      where: {
        id: item.id,
        extractionStatus: item.extractionStatus,
        extractionAttempts: item.extractionAttempts,
        extractionNextAttemptAt: item.extractionNextAttemptAt,
      },
      data: {
        extractionStatus: ExtractionStatus.EXTRACTING,
        extractionAttempts: attempts,
        extractionNextAttemptAt: new Date(Date.now() + LEASE_MS),
        extractionError: null,
      },
    });
    return count === 1 ? { ...item, extractionAttempts: attempts } : null;
  }

  private async run(item: Candidate): Promise<void> {
    try {
      await this.metadata.extract(item.userId, item.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Metadata extraction failed';
      const final = item.extractionAttempts >= MAX_EXTRACTION_ATTEMPTS;
      await this.prisma.savedItem.updateMany({
        where: { id: item.id },
        data: {
          extractionStatus: final ? ExtractionStatus.FAILED : ExtractionStatus.PENDING,
          extractionNextAttemptAt: final ? null : new Date(Date.now() + RETRY_DELAYS_MS[item.extractionAttempts - 1]),
          extractionError: message.slice(0, 1000),
        },
      });
    }
  }
}
