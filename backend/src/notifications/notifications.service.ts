import { SaveTaskEscalationDto } from './dto/task-escalation.dto';
import { resolveEmailRecipients } from './email-recipients';
import {
  BadRequestException,
  Injectable,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { UniqueDelivery } from './unique-delivery';
import { describeSteps } from '../tasks/checklist-structure';
import {
  NotificationChannelType,
  Prisma,
  TaskNotification,
  TaskEscalation,
  NotificationChannel,
} from '@prisma/client';
import { formatInTimeZone } from 'date-fns-tz';
import { safeFetch } from '../common/utils/url-validator.util';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { EncryptionService } from '../settings/encryption.service';
import { SettingsService } from '../settings/settings.service';
import {
  CreateNotificationChannelDto,
  UpdateNotificationChannelDto,
} from './dto/channel.dto';
import { SaveTaskNotificationsDto } from './dto/task-notification.dto';
import { PushService } from './push.service';
import { resolveEmailLogoUrl } from '../users/credentials-email.template';
import {
  TaskNotificationEvent,
  renderTaskNotificationEmail,
} from './task-notification-email.template';

interface ChannelConfig {
  [key: string]: unknown;
  webhookUrl?: string;
  botToken?: string;
  chatId?: string;
  method?: string;
  headers?: Record<string, string>;
  payloadTemplate?: unknown;
}

type ChannelDelivery = {
  type: string;
  config: ChannelConfig;
  message: string;
  subject: string;
  details: DetailLine[];
} & (
  | {
      scope: 'task';
      notification: TaskNotification;
      taskName: string;
      eventLabel: string;
      event: TaskNotificationEvent;
    }
  | { scope: 'broadcast' }
);

/** What the caller knows about the occurrence that triggered the notification. */
export interface TaskNotificationContext {
  /** Wait for delivery and propagate failures to the scheduler. */
  awaitDelivery?: boolean;
  deliveryKey?: string;
  /** Occurrence date, YYYY-MM-DD. */
  instanceDate?: string;
  /** Free-text reason given when the task was marked as failed. */
  comment?: string | null;
  /** Who marked the occurrence. */
  actor?: string | null;
  /** Title of the corrective action created together with the failure. */
  correctiveAction?: string | null;
  /** Only send through this notification row (each channel has its own reminder delay). */
  notificationId?: number;
  /** When the occurrence has to be finished. */
  deadline?: Date;
}

export interface DetailLine {
  label: string;
  value: string;
}

const PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Basse',
  MEDIUM: 'Moyenne',
  HIGH: 'Haute',
  CRITICAL: 'Critique',
};

/** What the occurrence itself recorded: the answered checklist and the corrective action. */
interface OccurrenceFacts {
  record?: unknown;
  action?: {
    title: string;
    assignee: string | null;
    dueDate: Date | null;
  } | null;
}

const MAX_STEP_VALUE_LENGTH = 200;
const MAX_STEPS_LENGTH = 1500;

/** YYYY-MM-DD (or a date) to DD/MM/YYYY, the way the recipients read it. */
export function frenchDate(value: string | Date): string {
  const iso =
    typeof value === 'string' ? value.slice(0, 10) : value.toISOString();
  const [year, month, day] = iso.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : String(value);
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

interface ListedStep {
  id: string;
  label: string;
  kind: string;
  required?: boolean;
  sub?: boolean;
  subStepsWhen?: 'ALWAYS' | 'FAILED';
}

const isListed = (step: unknown): step is ListedStep =>
  !!step &&
  typeof step === 'object' &&
  typeof (step as { label?: unknown }).label === 'string';

/**
 * One line per checklist step. Without a recorded answer the steps are only listed
 * (what had to be done); with one, each step shows what was ticked or typed.
 * Photo steps are left out: only an identifier is stored for them.
 */
export function formatChecklistSteps(
  checklist: unknown,
  record: unknown,
): string | undefined {
  if (!Array.isArray(checklist)) return undefined;
  const steps = checklist.filter(isListed).filter((s) => s.kind !== 'PHOTO');
  if (!steps.length) return undefined;

  const answers = new Map<string, unknown>();
  const problems = new Set<string>();
  const hasRecord = Array.isArray(record) && record.length > 0;
  if (hasRecord) {
    for (const answer of record as {
      id?: unknown;
      value?: unknown;
      problem?: unknown;
    }[]) {
      if (answer && typeof answer.id === 'string') {
        answers.set(answer.id, answer.value);
        if (answer.problem === true) problems.add(answer.id);
      }
    }
  }

  // The hierarchy is read from the whole checklist, photo steps included.
  const described = describeSteps(checklist.filter(isListed));
  const lines = described.flatMap(
    ({ step, parent, conditional, onlyIfFailed }) => {
      if (step.kind === 'PHOTO') return [];
      if (
        hasRecord &&
        onlyIfFailed &&
        !answers.has(step.id) &&
        answers.get(parent!.id) !== false
      ) {
        return [];
      }
      const indent = parent ? '↳ ' : '';
      const required = step.required ? ' (obligatoire)' : '';
      if (!hasRecord) {
        const condition = onlyIfFailed ? ' (si non conforme)' : '';
        return [`${indent}• ${step.label}${required}${condition}`];
      }
      const value = answers.get(step.id);
      if (problems.has(step.id)) {
        return [`${indent}⚠ ${step.label} : problème signalé`];
      }
      if (value === undefined || value === null || value === '') {
        return [`${indent}○ ${step.label} : non renseignée${required}`];
      }
      if (step.kind === 'CHECK') {
        const verdict = !conditional
          ? ''
          : value === true
            ? ' : conforme'
            : ' : non conforme';
        return [
          `${indent}${value === true ? '✔' : '✘'} ${step.label}${verdict}`,
        ];
      }
      return [
        `${indent}✔ ${step.label} : ${clip(String(value), MAX_STEP_VALUE_LENGTH)}`,
      ];
    },
  );
  return clip(lines.join('\n'), MAX_STEPS_LENGTH);
}

/** Setting that lists the channels the todolist uses; kept clean when a channel goes away. */
export const TODO_CHANNELS_SETTING = 'addons.todolist.notify.channelIds';

/** Email and push reach a person; every other channel posts one message for the whole team. */
const DEFAULT_ESCALATION_DELAY_HOURS = 24;

const numberList = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((v) => typeof v === 'number') : [];
const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];

const PERSONAL_CHANNEL_TYPES: NotificationChannelType[] = ['EMAIL', 'PUSH'];

const DEFAULT_REMINDER_OFFSET_MINUTES = 60;
/** Pause asked by a service (`Retry-After`): waited for when short, remembered when long. */
const MAX_RETRY_AFTER_WAIT_MS = 10_000;
const MAX_RETRY_AFTER_PAUSE_MS = 3_600_000;
const REMINDER_OFFSET_STEP_MINUTES = 15;
const MAX_REMINDER_OFFSET_MINUTES = 24 * 60;

const appBaseUrl = () =>
  (process.env.FRONTEND_URL || process.env.BACKEND_URL || '')
    .trim()
    .replace(/\/+$/, '');

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly emailService: EmailService,
    private readonly settingsService: SettingsService,
    private readonly pushService: PushService,
  ) {}

  async getChannels(enabled?: boolean) {
    const whereClause = enabled !== undefined ? { enabled } : {};
    const channels = await this.prisma.client.notificationChannel.findMany({
      where: whereClause,
      include: { _count: { select: { taskNotifications: true } } },
    });
    return channels.map((c: any) => this.mapChannelToDto(c));
  }

  async getChannelById(id: number) {
    const channel = await this.prisma.client.notificationChannel.findUnique({
      where: { id },
    });

    if (!channel) {
      throw new NotFoundException('Notification channel not found');
    }

    return this.mapChannelToDto(channel);
  }

  async createChannel(dto: CreateNotificationChannelDto) {
    const configString = dto.config ? JSON.stringify(dto.config) : '{}';
    const encryptedConfig = this.encryption.encrypt(configString);

    const channel = await this.prisma.client.notificationChannel.create({
      data: {
        type: dto.type,
        name: dto.name,
        config: encryptedConfig,
        enabled: dto.enabled ?? true,
      },
    });

    return this.mapChannelToDto(channel);
  }

  async updateChannel(id: number, dto: UpdateNotificationChannelDto) {
    const existing = await this.prisma.client.notificationChannel.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException('Notification channel not found');
    }

    const updateData: any = {};
    if (dto.type) updateData.type = dto.type;
    if (dto.name) updateData.name = dto.name;
    if (dto.enabled !== undefined) updateData.enabled = dto.enabled;

    if (dto.config) {
      // Reads only expose presence flags (booleans). Merge instead of replace so
      // a round trip (read, rename, save) never overwrites a secret with a flag,
      // and omitted fields keep their stored value.
      let stored: Record<string, unknown> = {};
      try {
        stored = this.decodeChannelConfig(existing);
      } catch {
        stored = {};
      }
      const merged: Record<string, unknown> = { ...stored };
      for (const [key, value] of Object.entries(
        dto.config as Record<string, unknown>,
      )) {
        const isPresenceFlag =
          typeof value === 'boolean' && typeof stored[key] !== 'boolean';
        if (isPresenceFlag) continue;
        merged[key] = value;
      }
      updateData.config = this.encryption.encrypt(JSON.stringify(merged));
    }

    const channel = await this.prisma.client.notificationChannel.update({
      where: { id },
      data: updateData,
    });

    return this.mapChannelToDto(channel);
  }

  async deleteChannel(id: number) {
    const existing = await this.prisma.client.notificationChannel.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException('Notification channel not found');
    }

    await this.prisma.client.notificationChannel.delete({
      where: { id },
    });
    await this.forgetTodoChannel(id);

    return { success: true };
  }

  async testChannel(id: number, testEmailAddress?: string) {
    const channel = await this.getChannelById(id);

    if (channel.type === 'EMAIL' || channel.type === 'EMAIL') {
      if (!testEmailAddress) {
        throw new BadRequestException(
          'testEmailAddress is required for EMAIL channel testing',
        );
      }

      // For testing, we pass temporary config to EmailService or rely on a unified send method.
      // Here we assume EmailService can be instructed to send a test email.
      // In a real scenario, EmailService might need tweaking to accept dynamic SMTP configs,
      // but if the system relies on global EMAIL settings, the DB config might just be a template.

      try {
        await this.emailService.sendTest(
          [testEmailAddress],
          'Taskmaster - Notification Test',
          `<p>Ceci est un test pour le canal de notification: <strong>${channel.name}</strong></p>`,
        );
        return { success: true, message: 'Email sent successfully' };
      } catch (error: any) {
        throw new BadRequestException(
          `Failed to send test email: ${error.message}`,
        );
      }
    }

    throw new BadRequestException(
      'Testing is currently only supported for EMAIL channels',
    );
  }

  /** A deleted channel must not stay selected for the todolist. */
  private async forgetTodoChannel(id: number) {
    try {
      const ids = await this.settingsService.getRawValue(TODO_CHANNELS_SETTING);
      if (Array.isArray(ids) && ids.includes(id)) {
        await this.settingsService.set(
          TODO_CHANNELS_SETTING,
          ids.filter((other) => other !== id),
        );
      }
    } catch (error) {
      this.logger.warn(
        `Could not unlink channel ${id} from the todolist: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Posts one message to the team channels among `channelIds` (Slack, Teams, Discord,
   * Telegram, webhook) that are still enabled. Email and push reach a person: the caller
   * sends those itself. Never throws.
   */
  async broadcast(
    channelIds: number[],
    subject: string,
    details: DetailLine[],
  ) {
    if (channelIds.length === 0) return;
    try {
      const channels = await this.prisma.client.notificationChannel.findMany({
        where: {
          id: { in: channelIds },
          enabled: true,
          type: { notIn: PERSONAL_CHANNEL_TYPES },
        },
      });
      const message = this.buildNotificationMessage(subject, details);
      for (const channel of channels) {
        await this.deliverChannel(channel, {
          scope: 'broadcast',
          message,
          subject,
          details,
        });
      }
    } catch (error) {
      this.logger.error('Failed to broadcast notification:', error);
    }
  }

  // ==========================================
  // Task Notifications
  // ==========================================

  private async assertTaskSiteAccess(taskId: number): Promise<void> {
    const task = await this.prisma.client.task.findUnique({
      where: { id: taskId },
      select: { siteId: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    if (
      !this.prisma.isSuperAdmin() &&
      !this.prisma.getUserSiteIds().includes(task.siteId)
    ) {
      throw new ForbiddenException('Task site access denied');
    }
  }

  async getTaskNotifications(taskId: number) {
    await this.assertTaskSiteAccess(taskId);
    const notifications = await this.prisma.client.taskNotification.findMany({
      where: { taskId },
    });
    return notifications;
  }

  async saveTaskNotifications(taskId: number, dto: SaveTaskNotificationsDto) {
    await this.assertTaskSiteAccess(taskId);

    for (const n of dto.notifications ?? []) {
      const offset = n.reminderOffsetMinutes;
      if (
        offset !== undefined &&
        (!Number.isInteger(offset) ||
          offset < REMINDER_OFFSET_STEP_MINUTES ||
          offset > MAX_REMINDER_OFFSET_MINUTES ||
          offset % REMINDER_OFFSET_STEP_MINUTES !== 0)
      ) {
        throw new BadRequestException(
          `reminderOffsetMinutes must be a multiple of ${REMINDER_OFFSET_STEP_MINUTES} between ${REMINDER_OFFSET_STEP_MINUTES} and ${MAX_REMINDER_OFFSET_MINUTES}`,
        );
      }
    }

    // Replace all existing notifications for this task in a transaction
    return this.prisma.client.$transaction(async (prisma) => {
      await prisma.taskNotification.deleteMany({
        where: { taskId },
      });

      if (!dto.notifications || dto.notifications.length === 0) {
        return [];
      }

      const toInsert = dto.notifications.map((n) => ({
        taskId,
        channelId: n.channelId,
        notifyOnFailed: n.notifyOnFailed ?? true,
        notifyOnMissing: n.notifyOnMissing ?? true,
        notifyOnReminder: n.notifyOnReminder ?? false,
        reminderOffsetMinutes:
          n.reminderOffsetMinutes ?? DEFAULT_REMINDER_OFFSET_MINUTES,
        emailUserIds: n.emailUserIds ?? Prisma.DbNull,
        emailGroupIds: n.emailGroupIds ?? Prisma.DbNull,
        emailCustom: n.emailCustom ?? Prisma.DbNull,
      }));

      await prisma.taskNotification.createMany({
        data: toInsert,
      });

      return await prisma.taskNotification.findMany({
        where: { taskId },
      });
    });
  }

  // ==========================================
  // Escalation
  // ==========================================

  async getTaskEscalation(taskId: number) {
    await this.assertTaskSiteAccess(taskId);
    const row = await this.prisma.client.taskEscalation.findUnique({
      where: { taskId },
    });
    return {
      enabled: !!row,
      delayHours: row?.delayHours ?? DEFAULT_ESCALATION_DELAY_HOURS,
      emailUserIds: numberList(row?.emailUserIds),
      emailGroupIds: numberList(row?.emailGroupIds),
      emailCustom: stringList(row?.emailCustom),
      channelIds: numberList(row?.channelIds),
    };
  }

  async saveTaskEscalation(taskId: number, dto: SaveTaskEscalationDto) {
    await this.assertTaskSiteAccess(taskId);
    if (!dto.enabled) {
      await this.prisma.client.taskEscalation.deleteMany({ where: { taskId } });
      return this.getTaskEscalation(taskId);
    }
    const data = {
      delayHours: dto.delayHours!,
      emailUserIds: dto.emailUserIds ?? [],
      emailGroupIds: dto.emailGroupIds ?? [],
      emailCustom: dto.emailCustom ?? [],
      channelIds: dto.channelIds ?? [],
    };
    if (
      !data.emailUserIds.length &&
      !data.emailGroupIds.length &&
      !data.emailCustom.length &&
      !data.channelIds.length
    ) {
      throw new BadRequestException(
        'An escalation needs at least one recipient or team channel',
      );
    }
    // `enabledAt` is only set on creation: editing must not skip pending occurrences.
    await this.prisma.client.taskEscalation.upsert({
      where: { taskId },
      create: { taskId, ...data },
      update: data,
    });
    return this.getTaskEscalation(taskId);
  }

  /**
   * Sends one escalation to its e-mail recipients and team channels. Each target keeps
   * its own receipt, so a retry only repeats what failed. Throws when nothing could
   * be sent, so that the caller tries again.
   */
  async dispatchEscalation(
    escalation: TaskEscalation,
    context: {
      instanceDate: string;
      deadline: Date;
      status: 'MISSING' | 'FAILED';
    },
  ): Promise<void> {
    const { taskId } = escalation;
    const task = await this.prisma.client.task.findUnique({
      where: { id: taskId },
      select: {
        name: true,
        description: true,
        priority: true,
        timezone: true,
        procedureUrl: true,
        executionChecklist: true,
      },
    });
    if (!task) return;

    const facts = await this.loadOccurrenceFacts(
      taskId,
      context.status === 'FAILED' ? 'FAILED' : 'OVERDUE',
      context.instanceDate,
    );
    const details: DetailLine[] = [
      {
        label: 'Situation',
        value: `${
          context.status === 'FAILED' ? 'En échec' : 'Non réalisée'
        }, toujours sans traitement ${escalation.delayHours} h après l'échéance`,
      },
      ...this.buildDetails(taskId, task, context, facts, 'ESCALATION'),
    ];
    const eventLabel = 'Escalade';
    const subject = `${eventLabel} : ${task.name} — ${frenchDate(context.instanceDate)}`;

    const targets: { id: number; send: () => Promise<unknown> }[] = [];
    const recipients = await resolveEmailRecipients(this.prisma.client, {
      emails: stringList(escalation.emailCustom),
      userIds: numberList(escalation.emailUserIds),
      groupIds: numberList(escalation.emailGroupIds),
    });
    if (recipients.length) {
      targets.push({
        id: 0,
        send: () =>
          this.sendTaskEmail(
            recipients,
            subject,
            details,
            'ESCALATION',
            task.name,
          ),
      });
    }
    const channelIds = numberList(escalation.channelIds);
    const channels = channelIds.length
      ? await this.prisma.client.notificationChannel.findMany({
          where: {
            id: { in: channelIds },
            enabled: true,
            type: { notIn: PERSONAL_CHANNEL_TYPES },
          },
        })
      : [];
    const message = this.buildNotificationMessage(eventLabel, details);
    for (const channel of channels) {
      targets.push({
        id: channel.id,
        send: async () => {
          const result = await this.deliverChannel(channel, {
            scope: 'broadcast',
            message,
            subject,
            details,
          });
          if (!result.ok) throw result.error;
        },
      });
    }
    if (!targets.length) {
      throw new Error(
        `Escalation of task ${taskId} has no reachable recipient or enabled channel`,
      );
    }

    const delivery = new UniqueDelivery(this.prisma.client);
    const failures: unknown[] = [];
    for (const target of targets) {
      try {
        await delivery.run(
          taskId,
          {
            type: 'channel',
            key: UniqueDelivery.escalationKey(context.instanceDate),
            notificationId: target.id,
          },
          target.send,
        );
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw failures[0];
  }

  // ==========================================
  // Dispatch Notifications
  // ==========================================

  /**
   * Tells the validator that an action awaits them, or whoever does it that it was refused.
   * Fire and forget: a delivery problem never blocks the change of state.
   */
  notifyActionValidation(
    actionId: number,
    event: 'SUBMITTED' | 'REJECTED',
    actorId: number,
  ): void {
    void this.deliverActionValidation(actionId, event, actorId).catch((error) =>
      this.logger.error(
        `Could not notify the validation of action ${actionId}: ${error}`,
      ),
    );
  }

  private async deliverActionValidation(
    actionId: number,
    event: 'SUBMITTED' | 'REJECTED',
    actorId: number,
  ): Promise<void> {
    const members = { select: { members: { select: { userId: true } } } };
    const action = await this.prisma.client.correctiveAction.findUnique({
      where: { id: actionId },
      include: {
        task: { select: { name: true } },
        assigneeGroup: members,
        validatorGroup: members,
      },
    });
    if (!action) return;
    const [personId, team] =
      event === 'SUBMITTED'
        ? [action.validatorId, action.validatorGroup]
        : [action.assigneeId, action.assigneeGroup];
    const userIds = [
      ...new Set([
        ...(personId ? [personId] : []),
        ...(team?.members.map((member) => member.userId) ?? []),
      ]),
    ].filter((id) => id !== actorId);
    const title =
      event === 'SUBMITTED'
        ? 'Action corrective à valider'
        : 'Action corrective refusée';
    const history = Array.isArray(action.history)
      ? (action.history as { comment?: string }[])
      : [];
    const comment = history[history.length - 1]?.comment;
    const base = appBaseUrl();
    const text = [
      `Tâche : ${action.task.name}`,
      `Date : ${frenchDate(action.instanceDate)}`,
      `Action : ${action.title}`,
      comment &&
        `${event === 'SUBMITTED' ? 'Résolution' : 'Motif du refus'} : ${comment}`,
      base && `Lien : ${base}/corrective-actions`,
    ]
      .filter(Boolean)
      .join('\n');
    const recipients = await resolveEmailRecipients(this.prisma.client, {
      userIds,
    });
    if (!recipients.length) {
      this.logger.warn(`No e-mail recipient for corrective action ${actionId}`);
    }
    await Promise.allSettled([
      ...(recipients.length
        ? [
            this.emailService.send({
              to: recipients,
              subject: `${title} : ${action.task.name}`,
              text,
            }),
          ]
        : []),
      ...userIds.map((userId) =>
        this.pushService.sendToUser(userId, {
          title,
          body: `${action.task.name} — ${action.title}`,
        }),
      ),
    ]);
  }

  /**
   * The one rule for failure alerts: an occurrence notifies when it becomes FAILED,
   * never when a FAILED occurrence is saved again (retry, edited comment, repeated API call).
   * Fire and forget: a delivery problem is logged and never blocks the caller.
   * Returns whether an alert was started.
   */
  notifyTaskFailure(
    taskId: number,
    change: {
      status: string;
      previousStatus?: string | null;
    },
    context: TaskNotificationContext,
  ): boolean {
    if (change.status !== 'FAILED' || change.previousStatus === 'FAILED')
      return false;
    void this.dispatchTaskNotifications(taskId, 'FAILED', context).catch(
      (error: unknown) => {
        this.logger.error(
          `Failed to dispatch FAILED notifications for task ${taskId}`,
          error,
        );
      },
    );
    return true;
  }

  async dispatchTaskNotifications(
    taskId: number,
    event: TaskNotificationEvent,
    context?: TaskNotificationContext,
  ) {
    try {
      const task = await this.prisma.client.task.findUnique({
        where: { id: taskId },
        select: {
          name: true,
          description: true,
          priority: true,
          timezone: true,
          procedureUrl: true,
          executionChecklist: true,
        },
      });

      if (!task) return;

      const notifications = await this.prisma.client.taskNotification.findMany({
        where: { taskId },
        include: { channel: true },
      });

      if (!notifications.length) return;

      const facts = await this.loadOccurrenceFacts(
        taskId,
        event,
        context?.instanceDate,
      );

      const failures: unknown[] = [];
      for (const notif of notifications) {
        if (
          context?.notificationId !== undefined &&
          notif.id !== context.notificationId
        ) {
          continue;
        }

        if (!notif.channel.enabled) {
          this.logger.warn(
            `Channel ${notif.channelId} is disabled, skipping ${event} notification for task ${taskId}`,
          );
          continue;
        }

        let shouldNotify = false;
        let eventLabel = '';

        switch (event) {
          case 'FAILED':
            shouldNotify = notif.notifyOnFailed;
            eventLabel = 'Échec de tâche';
            break;
          case 'OVERDUE':
            shouldNotify = notif.notifyOnMissing;
            eventLabel = 'Tâche non réalisée';
            break;
          case 'REMINDER':
            shouldNotify = notif.notifyOnReminder;
            eventLabel = 'Rappel de tâche';
            break;
        }

        if (!shouldNotify) continue;

        const details = this.buildDetails(taskId, task, context, facts, event);
        const message = this.buildNotificationMessage(eventLabel, details);
        // The date makes each occurrence a distinct subject (one ticket per failure in a helpdesk).
        const subject = `${eventLabel} : ${task.name}${
          context?.instanceDate ? ` — ${frenchDate(context.instanceDate)}` : ''
        }`;

        const send = async () => {
          const result = await this.deliverChannel(notif.channel, {
            scope: 'task',
            notification: notif,
            message,
            taskName: task.name,
            eventLabel,
            subject,
            details,
            event,
          });
          if (!result.ok) throw result.error;
        };
        try {
          if (context?.deliveryKey) {
            await new UniqueDelivery(this.prisma.client).run(
              taskId,
              {
                type: 'channel',
                key: context.deliveryKey,
                notificationId: notif.id,
              },
              send,
            );
          } else {
            await send();
          }
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length && (context?.awaitDelivery || event === 'OVERDUE')) {
        throw failures[0];
      }
    } catch (error) {
      this.logger.error(`Failed to dispatch notifications for task ${taskId}`);
      if (context?.awaitDelivery || event === 'OVERDUE') throw error;
    }
  }

  /** Answers and corrective action saved with the occurrence; never blocks a notification. */
  private async loadOccurrenceFacts(
    taskId: number,
    event: TaskNotificationEvent,
    instanceDate?: string,
  ): Promise<OccurrenceFacts> {
    if (!instanceDate || event === 'REMINDER') return {};
    try {
      const date = new Date(instanceDate);
      const key = { taskId_instanceDate: { taskId, instanceDate: date } };
      const [status, action] = await Promise.all([
        this.prisma.client.status.findUnique({
          where: key,
          select: { executionRecord: true },
        }),
        event === 'FAILED'
          ? this.prisma.client.correctiveAction.findUnique({
              where: key,
              select: {
                title: true,
                dueDate: true,
                assignee: { select: { username: true, fullname: true } },
                assigneeGroup: { select: { name: true } },
              },
            })
          : null,
      ]);
      return {
        record: status?.executionRecord,
        action: action
          ? {
              title: action.title,
              dueDate: action.dueDate,
              assignee:
                action.assignee?.fullname ||
                action.assignee?.username ||
                action.assigneeGroup?.name ||
                null,
            }
          : null,
      };
    } catch (error) {
      this.logger.warn(
        `Could not load the checklist of task ${taskId} for the ${event} notification: ${error}`,
      );
      return {};
    }
  }

  /** The facts shared by every channel; empty ones are left out. */
  private buildDetails(
    taskId: number,
    task: {
      name: string;
      description: string | null;
      priority: string | null;
      timezone?: string | null;
      procedureUrl?: string | null;
      executionChecklist?: unknown;
    },
    context?: TaskNotificationContext,
    facts: OccurrenceFacts = {},
    event?: TaskNotificationEvent,
  ): DetailLine[] {
    const lines: DetailLine[] = [{ label: 'Tâche', value: task.name }];
    if (context?.instanceDate) {
      lines.push({ label: 'Date', value: frenchDate(context.instanceDate) });
    }
    if (context?.deadline) {
      lines.push({
        label: 'Échéance',
        value: formatInTimeZone(
          context.deadline,
          task.timezone || 'UTC',
          'dd/MM/yyyy HH:mm',
        ),
      });
    }
    if (task.priority) {
      lines.push({
        label: 'Priorité',
        value: PRIORITY_LABELS[task.priority] ?? task.priority,
      });
    }
    if (context?.actor) {
      lines.push({ label: 'Signalé par', value: context.actor });
    }
    if (context?.comment?.trim()) {
      lines.push({ label: 'Motif', value: context.comment.trim() });
    }
    const action = facts.action;
    const actionTitle = action?.title ?? context?.correctiveAction;
    if (actionTitle) {
      lines.push({
        label: 'Action corrective',
        value: [
          actionTitle,
          action?.assignee ? `Assignée à : ${action.assignee}` : null,
          action?.dueDate ? `Avant le : ${frenchDate(action.dueDate)}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }
    if (event && event !== 'REMINDER') {
      const steps = formatChecklistSteps(task.executionChecklist, facts.record);
      if (steps) lines.push({ label: 'Étapes', value: steps });
    }
    if (task.procedureUrl) {
      lines.push({ label: 'Procédure', value: task.procedureUrl });
    }
    if (task.description) {
      lines.push({ label: 'Description', value: task.description });
    }
    const base = appBaseUrl();
    if (base) {
      lines.push({
        label: 'Lien',
        value: `${base}/task-definitions/${taskId}`,
      });
    }
    return lines;
  }

  private buildNotificationMessage(
    eventLabel: string,
    details: DetailLine[],
  ): string {
    return `🚨 *${eventLabel}*\n\n${details
      .map((line) => `*${line.label}:* ${line.value}`)
      .join('\n')}`;
  }

  /** A single decoding boundary; never expose parser errors or encrypted values. */
  private decodeChannelConfig(
    channel: Pick<NotificationChannel, 'id' | 'config'>,
  ): ChannelConfig {
    if (!channel.config) return {};
    try {
      const config: unknown = JSON.parse(
        this.encryption.decrypt(channel.config),
      );
      if (!config || typeof config !== 'object' || Array.isArray(config))
        throw new Error();
      return config as ChannelConfig;
    } catch {
      throw new Error(`Failed to decrypt config for channel ${channel.id}`);
    }
  }

  private async deliverChannel(
    channel: Pick<NotificationChannel, 'id' | 'type' | 'config'>,
    delivery:
      | Omit<Extract<ChannelDelivery, { scope: 'task' }>, 'type' | 'config'>
      | Omit<
          Extract<ChannelDelivery, { scope: 'broadcast' }>,
          'type' | 'config'
        >,
  ): Promise<{ ok: true } | { ok: false; error: unknown }> {
    try {
      await this.sendToChannel({
        ...delivery,
        type: channel.type,
        config: this.decodeChannelConfig(channel),
      });
      return { ok: true };
    } catch (error) {
      // Errors may contain provider credentials: only log channel identity here.
      this.logger.error(
        `Failed to deliver ${channel.type} notification on channel ${channel.id}`,
      );
      return { ok: false, error };
    }
  }

  private async sendToChannel(delivery: ChannelDelivery) {
    const { type, config, message, subject, details } = delivery;
    switch (type) {
      case 'SLACK':
      case 'TEAMS':
      case 'TELEGRAM':
      case 'DISCORD':
        return this.sendProviderWebhook(type, config, message);
      case 'EMAIL':
        return (
          delivery.scope === 'task' &&
          this.sendEmail(
            delivery.notification,
            subject,
            details,
            delivery.event,
            delivery.taskName,
          )
        );
      case 'WEBHOOK':
        return this.sendWebhook(
          config,
          message,
          delivery.scope === 'task' ? delivery.taskName : subject,
          delivery.scope === 'task' ? delivery.eventLabel : subject,
        );
      case 'PUSH':
        return this.sendPush(config, message);
      default:
        this.logger.warn(`Unknown channel type: ${type}`);
    }
  }

  /** Addresses that asked for a long pause, and until when. */
  private readonly pausedUntil = new Map<string, number>();

  private async sendHttp(
    channel: string,
    ...args: Parameters<typeof safeFetch>
  ): Promise<void> {
    const address = String(args[0]);
    if ((this.pausedUntil.get(address) ?? 0) > Date.now()) {
      throw new Error(`${channel}: paused at the request of the service`);
    }
    this.pausedUntil.delete(address);

    let response: Awaited<ReturnType<typeof safeFetch>>;
    try {
      response = await safeFetch(...args);
    } catch {
      // Provider URLs and transport errors can contain credentials.
      const message = `${channel}: request failed`;
      this.logger.error(message);
      throw new Error(message);
    }
    if (response.ok) return;

    const message = `${channel}: HTTP ${response.status}`;
    this.logger.error(message);
    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After');
      if (retryAfter) {
        const delay = /^\d+$/.test(retryAfter)
          ? Number(retryAfter) * 1000
          : Date.parse(retryAfter) - Date.now();
        if (delay > MAX_RETRY_AFTER_WAIT_MS) {
          // The audit waits for this answer: it goes on, and the next attempts stop here.
          this.pausedUntil.set(
            address,
            Date.now() + Math.min(delay, MAX_RETRY_AFTER_PAUSE_MS),
          );
        } else if (delay > 0) {
          // Delay propagation so the caller cannot retry before Retry-After.
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }
    throw new Error(message);
  }

  private async sendProviderWebhook(
    type: string,
    config: ChannelConfig,
    text: string,
  ) {
    const telegram = type === 'TELEGRAM';
    if (telegram ? !config.botToken || !config.chatId : !config.webhookUrl) {
      throw new Error(`${type}: incomplete channel configuration`);
    }
    const url = telegram
      ? `https://api.telegram.org/bot${config.botToken}/sendMessage`
      : config.webhookUrl!;
    const body = telegram
      ? { chat_id: config.chatId, text, parse_mode: 'Markdown' }
      : { [type === 'DISCORD' ? 'content' : 'text']: text };
    await this.sendHttp(
      type,
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      { timeoutMs: 5000, allowHttp: false },
    );
  }

  private async sendWebhook(
    config: ChannelConfig,
    text: string,
    taskName: string,
    eventLabel: string,
  ) {
    if (!config.webhookUrl)
      throw new Error('WEBHOOK: incomplete channel configuration');

    const method = config.method || 'POST';
    const headers = {
      'Content-Type': 'application/json',
      ...(config.headers || {}),
    };

    // Basic templating if payload is defined
    let body;
    if (config.payloadTemplate) {
      try {
        const values: Record<string, string> = {
          message: text,
          taskName,
          eventLabel,
        };
        // A replacer transforms string values before JSON escaping; inserted
        // placeholders and replacement patterns are never interpreted again.
        body = JSON.stringify(config.payloadTemplate, (_key, value) =>
          typeof value === 'string'
            ? value.replace(
                /{{(message|taskName|eventLabel)}}/g,
                (_match, name: string) => values[name],
              )
            : value,
        );
      } catch {
        body = JSON.stringify({ message: text });
      }
    } else {
      body = JSON.stringify({ message: text });
    }

    await this.sendHttp(
      'WEBHOOK',
      config.webhookUrl,
      { method, headers, body },
      { timeoutMs: 10000, allowHttp: false },
    );
  }

  private async sendEmail(
    notif: TaskNotification,
    subject: string,
    details: DetailLine[],
    event: TaskNotificationEvent,
    taskName: string,
  ) {
    const recipients = await resolveEmailRecipients(this.prisma.client, {
      emails: Array.isArray(notif.emailCustom) ? notif.emailCustom : [],
      userIds: Array.isArray(notif.emailUserIds) ? notif.emailUserIds : [],
      groupIds: Array.isArray(notif.emailGroupIds) ? notif.emailGroupIds : [],
    });

    if (recipients.length === 0) {
      this.logger.warn(
        `Email "${subject}" not sent: channel ${notif.channelId} has no recipient`,
      );
      return;
    }

    await this.sendTaskEmail(recipients, subject, details, event, taskName);
  }

  private async sendTaskEmail(
    recipients: string[],
    subject: string,
    details: DetailLine[],
    event: TaskNotificationEvent,
    taskName: string,
  ) {
    const [appTitle, logo] = await Promise.all([
      this.settingsService.getRawValue('app.title'),
      this.settingsService.getRawValue('app.logoUrl'),
    ]);

    const sent = await this.emailService.send({
      to: recipients,
      subject,
      html: renderTaskNotificationEmail({
        event,
        taskName,
        details,
        appTitle: appTitle || 'Taskmaster',
        logoUrl: resolveEmailLogoUrl(logo, appBaseUrl()),
      }),
      text: details.map((line) => `${line.label} : ${line.value}`).join('\n'),
    });
    if (!sent) {
      throw new Error(
        `Email "${subject}" was not sent (email disabled, provider error or circuit open)`,
      );
    }
  }

  private async sendPush(config: ChannelConfig, text: string) {
    await this.pushService.sendViaChannelConfig(config, text);
  }

  private mapChannelToDto(channel: any) {
    let decryptedConfig = {};
    try {
      decryptedConfig = this.decodeChannelConfig(channel);
    } catch {
      decryptedConfig = { error: 'Failed to decrypt config' };
    }

    return {
      id: channel.id,
      type: channel.type,
      name: channel.name,
      // Configuration values are write-only, including future provider fields.
      config: Object.fromEntries(
        Object.entries(decryptedConfig).map(([key, value]) => [
          key,
          value !== null && value !== undefined && value !== '',
        ]),
      ),
      enabled: channel.enabled,
      createdAt: channel.createdAt,
      updatedAt: channel.updatedAt,
      // Only the list loads the count; other callers get 0.
      taskCount: channel._count?.taskNotifications ?? 0,
    };
  }
}
