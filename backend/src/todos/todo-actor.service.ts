import { Injectable } from '@nestjs/common';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { PrismaService } from '../prisma/prisma.service';

/** The person acting on the todolist. */
export interface TodoActor {
  userId: number;
  role: string;
  /**
   * Every site of the person, whatever the one picked in the header: the todolist is one
   * place for all of them. null = no limit (super administrator).
   */
  siteIds: number[] | null;
  /** Where a new todo goes when no site is asked for: the one picked in the header. */
  siteId?: number;
  groupIds: number[];
}

@Injectable()
export class TodoActorService {
  constructor(private readonly prisma: PrismaService) {}

  async of(user: JwtPayload): Promise<TodoActor> {
    const memberships = await this.prisma.client.userGroupMembership.findMany({
      where: { userId: user.sub },
      select: { groupId: true },
    });
    return {
      userId: user.sub,
      role: user.role,
      siteIds: this.prisma.isSuperAdmin() ? null : this.prisma.getUserSiteIds(),
      siteId: this.prisma.getCurrentSiteId(),
      groupIds: memberships.map((m: { groupId: number }) => m.groupId),
    };
  }
}
