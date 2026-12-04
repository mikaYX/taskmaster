import PDFDocument from 'pdfkit';
import { AUDIT_FILE_TEXT, fill, type AuditFileLang } from './audit-file-text';

export interface AuditFilePhoto {
  id: string;
  mimeType: string;
  data?: Buffer;
  omitted?: 'format' | 'limit' | 'missing' | 'unreadable';
}

export interface AuditFileOccurrence {
  date: string;
  taskName: string;
  taskDeleted: boolean;
  status: string;
  by: string | null;
  updatedAt: Date;
  comment: string | null;
  answers: {
    label: string;
    kind: string;
    value: unknown;
    /** Sub-step listed under its main step. */
    nested?: boolean;
    /** Answered "compliant / non-compliant" rather than ticked. */
    conditional?: boolean;
    /** Pointed out as the cause of the failure. */
    problem?: boolean;
    photo?: AuditFilePhoto;
  }[];
}

export interface AuditFileData {
  site: { name: string; code: string };
  lang: AuditFileLang;
  timeZone: string;
  startDate: string;
  endDate: string;
  generatedBy: string;
  occurrences: AuditFileOccurrence[];
  actions: {
    date: string;
    taskName: string;
    taskDeleted: boolean;
    title: string;
    state: string;
    assignee: string | null;
    dueDate: string | null;
    resolution: string | null;
    /** Set on actions whose closing needs an approval. */
    validator?: string | null;
    /** Who submitted, approved, refused or reopened, and why. */
    history?: { event: string; by: string; at: Date; comment: string | null }[];
    closedAt: Date | null;
  }[];
  overrides: {
    date: string;
    taskName: string;
    taskDeleted: boolean;
    action: string;
    targetDate: string | null;
    reason: string | null;
  }[];
  log: {
    entries: {
      at: Date;
      actor: string | null;
      action: string;
      taskName: string;
    }[];
    truncated: boolean;
    retentionDays: number;
    incomplete: boolean;
  } | null;
}

const STATUS = {
  SUCCESS: { key: 'statusSuccess', color: '#16a34a' },
  FAILED: { key: 'statusFailed', color: '#dc2626' },
  MISSING: { key: 'statusMissing', color: '#d97706' },
  RUNNING: { key: 'statusRunning', color: '#2563eb' },
} as const;
const HISTORY = {
  SUBMITTED: 'historySubmitted',
  APPROVED: 'historyApproved',
  REJECTED: 'historyRejected',
  REOPENED: 'historyReopened',
} as const;
const OMITTED = {
  format: 'photoFormat',
  limit: 'photoLimit',
  missing: 'photoMissing',
  unreadable: 'photoUnreadable',
} as const;
const MARGIN = 40;
const PHOTO_BOX: [number, number] = [240, 180];

const formatter = (locale: string, timeZone: string) => {
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  } as const;
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  }
};

/** Renders the audit file of one site over one period. */
export function renderAuditFile(data: AuditFileData): Promise<Buffer> {
  const text = AUDIT_FILE_TEXT[data.lang];
  const format = formatter(text.locale, data.timeZone);
  const dateTime = (date: Date) => format.format(date);
  const calendarDay = (value: string) => {
    const [year, month, date] = value.split('-');
    return data.lang === 'fr'
      ? `${date}/${month}/${year}`
      : `${month}/${date}/${year}`;
  };
  const named = (item: { taskName: string; taskDeleted: boolean }) =>
    item.taskDeleted
      ? fill(text.deletedTask, { name: item.taskName })
      : item.taskName;
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    bufferPages: true,
    info: {
      Title: `${AUDIT_FILE_TEXT[data.lang].title} ${data.site.code}`,
      Author: 'Taskmaster',
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  let regular = 'Helvetica';
  let bold = 'Helvetica-Bold';
  try {
    doc.registerFont(
      'Body',
      require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),
    );
    doc.registerFont(
      'Body-Bold',
      require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'),
    );
    regular = 'Body';
    bold = 'Body-Bold';
  } catch {
    // The built-in fonts remain usable for Western European text.
  }
  const face = (doc.font(regular) as unknown as { _font?: { font?: any } })
    ._font?.font;
  /** Replaces what the font cannot draw; line breaks are kept. */
  const safe = (value: string) =>
    [...value.replace(/\r/g, '').replace(/[\t\u00a0\u202f]/g, ' ')]
      .map((char) => {
        const code = char.codePointAt(0)!;
        if (char === '\n') return char;
        if (typeof face?.hasGlyphForCodePoint === 'function') {
          return face.hasGlyphForCodePoint(code) ? char : '?';
        }
        return code >= 0x20 && code <= 0xff ? char : '?';
      })
      .join('');

  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN - 24;
  const room = (height: number) => {
    if (doc.y + height > bottom()) doc.addPage();
  };
  const write = (
    text: string,
    options: {
      size?: number;
      color?: string;
      strong?: boolean;
      indent?: number;
    } = {},
  ) => {
    const indent = options.indent ?? 0;
    room((options.size ?? 9) * 2);
    doc
      .font(options.strong ? bold : regular)
      .fontSize(options.size ?? 9)
      .fillColor(options.color ?? '#1e293b')
      .text(safe(text), MARGIN + indent, doc.y, { width: width - indent });
  };
  const section = (title: string) => {
    room(60);
    doc.moveDown();
    write(title, { size: 14, strong: true, color: '#1e40af' });
    doc
      .moveTo(MARGIN, doc.y + 2)
      .lineTo(MARGIN + width, doc.y + 2)
      .strokeColor('#cbd5e1')
      .stroke();
    doc.moveDown(0.6);
  };

  write(text.title, { size: 22, strong: true });
  write(`${data.site.name} (${data.site.code})`, { size: 13 });
  write(
    fill(text.period, {
      start: calendarDay(data.startDate),
      end: calendarDay(data.endDate),
    }),
    { size: 11 },
  );
  write(
    fill(text.generated, {
      date: dateTime(new Date()),
      name: data.generatedBy,
    }),
    { color: '#64748b' },
  );
  write(fill(text.timeZone, { zone: format.resolvedOptions().timeZone }), {
    color: '#64748b',
  });

  section(text.summary);
  for (const [status, { key }] of Object.entries(STATUS)) {
    const value = data.occurrences.filter((o) => o.status === status).length;
    write(fill(text.count, { label: text[key], value }));
  }
  write(
    fill(text.count, { label: text.actionCount, value: data.actions.length }),
  );
  write(text.recordedOnly, { color: '#64748b' });

  section(text.occurrences);
  if (!data.occurrences.length) write(text.noOccurrence);
  for (const occurrence of data.occurrences) {
    room(60);
    const status = STATUS[occurrence.status as keyof typeof STATUS];
    write(`${calendarDay(occurrence.date)} — ${named(occurrence)}`, {
      size: 10,
      strong: true,
    });
    write(
      [
        status ? text[status.key] : occurrence.status,
        occurrence.by,
        fill(text.recordedAt, { date: dateTime(occurrence.updatedAt) }),
      ]
        .filter(Boolean)
        .join(' · '),
      { color: status?.color ?? '#1e293b' },
    );
    if (occurrence.comment) {
      write(fill(text.comment, { text: occurrence.comment }), { indent: 12 });
    }
    for (const answer of occurrence.answers) {
      const indent = answer.nested ? 24 : 12;
      if (answer.kind !== 'PHOTO') {
        const [yes, no] = answer.conditional
          ? [text.compliant, text.nonCompliant]
          : [text.done, text.notDone];
        const value =
          typeof answer.value === 'boolean'
            ? answer.value
              ? yes
              : no
            : String(answer.value ?? '');
        const shown = [value, answer.problem ? text.problem : '']
          .filter(Boolean)
          .join(' — ');
        write(fill(text.count, { label: answer.label, value: shown }), {
          indent,
          ...(answer.problem && { color: '#be123c' }),
        });
        continue;
      }
      const photo = answer.photo;
      const reference = fill(text.photo, {
        label: answer.problem
          ? `${answer.label} — ${text.problem}`
          : answer.label,
        id: String(answer.value),
      });
      if (!photo?.data) {
        write(`${reference} (${text[OMITTED[photo?.omitted ?? 'missing']]})`, {
          indent,
        });
        continue;
      }
      room(PHOTO_BOX[1] + 30);
      write(reference, { indent });
      try {
        const top = doc.y + 4;
        doc.image(photo.data, MARGIN + indent, top, { fit: PHOTO_BOX });
        doc.y = top + PHOTO_BOX[1] + 4;
      } catch {
        write(`(${text.photoUnreadable})`, { indent });
      }
    }
    doc.moveDown(0.6);
  }

  section(text.actions);
  if (!data.actions.length) write(text.noAction);
  for (const action of data.actions) {
    room(48);
    write(`${calendarDay(action.date)} — ${named(action)} · ${action.title}`, {
      strong: true,
    });
    write(
      [
        action.state === 'PENDING'
          ? text.pending
          : action.state !== 'CLOSED'
            ? text.open
            : action.closedAt
              ? fill(text.closedAt, { date: dateTime(action.closedAt) })
              : text.closed,
        action.validator
          ? fill(text.validator, { name: action.validator })
          : null,
        action.assignee
          ? fill(text.assignedTo, { name: action.assignee })
          : null,
        action.dueDate
          ? fill(text.due, { date: calendarDay(action.dueDate) })
          : null,
      ]
        .filter(Boolean)
        .join(' · '),
    );
    if (action.resolution) {
      write(fill(text.resolution, { text: action.resolution }), { indent: 12 });
    }
    for (const entry of action.history ?? []) {
      const key = HISTORY[entry.event as keyof typeof HISTORY];
      if (!key) continue;
      const line = fill(text[key], {
        date: dateTime(entry.at),
        name: entry.by,
      });
      write(entry.comment ? `${line} — ${entry.comment}` : line, {
        size: 8,
        indent: 12,
      });
    }
    doc.moveDown(0.4);
  }

  if (data.overrides.length) {
    section(text.overrides);
    for (const override of data.overrides) {
      const change = override.targetDate
        ? fill(text.moved, { date: calendarDay(override.targetDate) })
        : text.skipped;
      write(
        `${calendarDay(override.date)} — ${named(override)} · ${change}${override.reason ? ` (${override.reason})` : ''}`,
      );
    }
  }

  section(text.log);
  if (!data.log) {
    write(text.logRestricted);
  } else {
    if (data.log.incomplete) {
      write(fill(text.logRetention, { days: data.log.retentionDays }), {
        color: '#b45309',
      });
    }
    if (!data.log.entries.length) write(text.noLog);
    for (const entry of data.log.entries) {
      write(
        `${dateTime(entry.at)} · ${entry.actor ?? text.system} · ${entry.action} · ${entry.taskName}`,
        { size: 8 },
      );
    }
    if (data.log.truncated) {
      write(text.logTruncated, { color: '#b45309' });
    }
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // Drawing below the bottom margin would otherwise add a page.
    doc.page.margins.bottom = 0;
    doc
      .font(regular)
      .fontSize(8)
      .fillColor('#94a3b8')
      .text(
        fill(text.page, { page: i - range.start + 1, total: range.count }),
        MARGIN,
        doc.page.height - MARGIN,
        { width, align: 'right', lineBreak: false },
      );
  }
  doc.end();
  return done;
}
