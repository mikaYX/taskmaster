import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

export type ActionEvent = 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REOPENED';

/** The history with one more event, the name being kept as it was that day. */
export async function historyWith(
  prisma: PrismaService,
  history: unknown,
  user: JwtPayload,
  entry: { event: ActionEvent; comment?: string },
): Promise<Prisma.InputJsonValue> {
  const author = await prisma.client.user.findUnique({
    where: { id: user.sub },
    select: { username: true, fullname: true },
  });
  return [
    ...(Array.isArray(history) ? (history as Prisma.InputJsonValue[]) : []),
    {
      ...entry,
      byName: author?.fullname || author?.username || 'unknown',
      at: new Date().toISOString(),
    },
  ];
}
