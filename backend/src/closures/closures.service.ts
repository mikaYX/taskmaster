import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma';
import { SettingsService } from '../settings/settings.service';
import {
  type Day,
  addToDay,
  columnOfDay,
  dayIn,
  dayOfColumn,
  daysBetween,
  getTimeZoneForCountry,
} from '../common/utils/date.utils';
import type { CreateClosureDto, UpdateClosureDto } from './dto/closure.dto';

export const MAX_CLOSURE_DAYS = 366;

const include = {
  site: { select: { id: true, name: true, country: true, timezone: true } },
  group: {
    select: {
      id: true,
      name: true,
      site: { select: { id: true, name: true, country: true, timezone: true } },
    },
  },
} satisfies Prisma.ClosureInclude;

type Row = Prisma.ClosureGetPayload<{ include: typeof include }>;
type Place = { country: string | null; timezone: string | null } | null;

/**
 * Days that have begun are never reopened nor closed after the fact: the audit
 * would mark them as missed, or their validated tasks would leave the board.
 */
@Injectable()
export class ClosuresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async list() {
    const mine = await this.mySites();
    const rows = await this.prisma.client.closure.findMany({
      where: mine
        ? {
            OR: [
              { siteId: null, groupId: null },
              { siteId: { in: mine } },
              { group: { siteId: { in: mine } } },
            ],
          }
        : {},
      include,
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    });
    const country = await this.settings.getRawValue('app.country');
    return rows.map((row) => this.toResponse(row, country, mine));
  }

  async create(dto: CreateClosureDto) {
    if (dto.siteId != null && dto.groupId != null) {
      throw new BadRequestException('Choose a site or a team, not both');
    }
    const place = await this.placeOf(dto);
    await this.assertCanManage(dto.groupId != null, place?.id);
    this.assertDates(dto.startDate, dto.endDate);
    if (dto.startDate < (await this.today(place))) {
      throw new BadRequestException('A closure cannot start in the past');
    }
    const row = await this.prisma.client.closure.create({
      data: {
        label: dto.label.trim(),
        startDate: columnOfDay(dto.startDate),
        endDate: columnOfDay(dto.endDate),
        siteId: dto.siteId ?? null,
        groupId: dto.groupId ?? null,
        createdById: this.prisma.getCurrentUser()?.id ?? null,
      },
      include,
    });
    return this.respond(row);
  }

  async update(id: number, dto: UpdateClosureDto) {
    const row = await this.findManaged(id);
    const today = await this.today(row.site ?? row.group?.site ?? null);
    const before = {
      start: dayOfColumn(row.startDate),
      end: dayOfColumn(row.endDate),
    };
    const start = dto.startDate ?? before.start;
    const end = dto.endDate ?? before.end;
    const moved = start !== before.start || end !== before.end;

    if (moved) {
      this.assertDates(start, end);
      if (before.end < today) {
        throw new BadRequestException('A past closure keeps its dates');
      }
      if (start !== before.start && (before.start < today || start < today)) {
        throw new BadRequestException(
          'The first day of a closure cannot change once it has begun',
        );
      }
      if (end < today) {
        throw new BadRequestException('A closure cannot end in the past');
      }
    }
    const updated = await this.prisma.client.closure.update({
      where: { id },
      data: {
        label: dto.label?.trim(),
        ...(moved && {
          startDate: columnOfDay(start),
          endDate: columnOfDay(end),
          announcedAt: new Date(),
        }),
      },
      include,
    });
    return this.respond(updated);
  }

  /** Deleted before it begins; once begun, it ends the day before instead. */
  async remove(id: number): Promise<{ ended: boolean }> {
    const row = await this.findManaged(id);
    const today = await this.today(row.site ?? row.group?.site ?? null);
    if (dayOfColumn(row.endDate) < today) {
      throw new BadRequestException('A past closure cannot be deleted');
    }
    if (dayOfColumn(row.startDate) >= today) {
      await this.prisma.client.closure.delete({ where: { id } });
      return { ended: false };
    }
    await this.prisma.client.closure.update({
      where: { id },
      data: { endDate: columnOfDay(addToDay(today, -1)) },
    });
    return { ended: true };
  }

  private assertDates(start: Day, end: Day): void {
    for (const day of [start, end]) {
      const date = columnOfDay(day);
      if (Number.isNaN(+date) || dayOfColumn(date) !== day) {
        throw new BadRequestException(`Invalid date: ${day}`);
      }
    }
    if (end < start) {
      throw new BadRequestException('The last day is before the first one');
    }
    if (daysBetween(start, end) >= MAX_CLOSURE_DAYS) {
      throw new BadRequestException(
        `A closure lasts ${MAX_CLOSURE_DAYS} days at most`,
      );
    }
  }

  /** The site a closure is about: its own or the one of its team. Null for every site. */
  private async placeOf(dto: CreateClosureDto) {
    const select = { id: true, country: true, timezone: true };
    if (dto.groupId != null) {
      const group = await this.prisma.client.group.findFirst({
        where: { id: dto.groupId, deletedAt: null },
        select: { site: { select } },
      });
      if (!group) throw new NotFoundException('Team not found');
      return group.site;
    }
    if (dto.siteId == null) return null;
    const site = await this.prisma.client.site.findUnique({
      where: { id: dto.siteId },
      select,
    });
    if (!site) throw new NotFoundException('Site not found');
    return site;
  }

  private async findManaged(id: number): Promise<Row> {
    const row = await this.prisma.client.closure.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Closure not found');
    await this.assertCanManage(
      row.groupId !== null,
      row.site?.id ?? row.group?.site.id,
    );
    return row;
  }

  /** Administrators: everything. Managers: the teams of their sites. */
  private async assertCanManage(
    isTeam: boolean,
    siteId?: number,
  ): Promise<void> {
    const mine = await this.mySites();
    if (this.canManage(mine, isTeam, siteId)) return;
    throw new ForbiddenException(
      isTeam
        ? 'This team does not belong to one of your sites'
        : 'Only an administrator can close a site',
    );
  }

  private canManage(mine: number[] | null, isTeam: boolean, siteId?: number) {
    if (!mine) return true;
    return isTeam && siteId !== undefined && mine.includes(siteId);
  }

  /** Read from the database: the token can be up to 15 minutes old. Null = every site. */
  private async mySites(): Promise<number[] | null> {
    const user = this.prisma.getCurrentUser();
    if (user?.role === 'SUPER_ADMIN') return null;
    if (user?.role !== 'MANAGER') throw new ForbiddenException();
    const rows = await this.prisma.client.userSiteAssignment.findMany({
      where: { userId: user.id },
      select: { siteId: true },
    });
    return rows.map((row) => row.siteId);
  }

  private async today(place: Place): Promise<Day> {
    return this.todayIn(place, await this.settings.getRawValue('app.country'));
  }

  private todayIn(place: Place, country: string): Day {
    return dayIn(
      new Date(),
      place?.timezone || getTimeZoneForCountry(place?.country || country),
    );
  }

  private async respond(row: Row) {
    const country = await this.settings.getRawValue('app.country');
    return this.toResponse(row, country, await this.mySites());
  }

  private toResponse(row: Row, country: string, mine: number[] | null) {
    const place = row.site ?? row.group?.site ?? null;
    const today = this.todayIn(place, country);
    const startDate = dayOfColumn(row.startDate);
    const endDate = dayOfColumn(row.endDate);
    return {
      id: row.id,
      label: row.label,
      startDate,
      endDate,
      site: row.site && { id: row.site.id, name: row.site.name },
      group: row.group && {
        id: row.group.id,
        name: row.group.name,
        siteId: row.group.site.id,
        siteName: row.group.site.name,
      },
      state:
        endDate < today ? 'past' : startDate > today ? 'upcoming' : 'current',
      today,
      canManage: this.canManage(mine, row.groupId !== null, place?.id),
    };
  }
}
