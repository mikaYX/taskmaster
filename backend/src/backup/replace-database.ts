import { LAST_SLOT_PREFIX } from '../scheduler/scheduled-slot.service';

/** Doubles the quote character, as SQL expects inside a quoted name or text. */
const quote = (value: string, mark: '"' | "'") =>
  mark + value.split(mark).join(mark + mark) + mark;

/**
 * SQL run before the content of an archive: opens the transaction, then removes what
 * the schema holds. Objects are dropped one by one, not the schema itself: it can
 * belong to another role (databases created before PostgreSQL 15). What an extension
 * brought is left alone.
 *
 * `pg_restore --clean` is not enough here: it only knows the objects of the archive,
 * so tables added since then block it or survive it.
 */
export function emptySchemaSql(schema: string): string {
  const name = quote(quote(schema, '"'), "'");
  return `
SET LOCAL client_min_messages = warning;
SET LOCAL lock_timeout = '2min';
DO $empty$
DECLARE
  target oid := ${name}::regnamespace;
  command text;
  commands text[];
BEGIN
  SELECT array_agg(format('DROP %s IF EXISTS %I.%I CASCADE',
      CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW'
        WHEN 'f' THEN 'FOREIGN TABLE' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,
      n.nspname, c.relname) ORDER BY c.relkind = 'S', c.oid)
    INTO commands
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relnamespace = target AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid
        AND d.classid = 'pg_class'::regclass AND d.deptype = 'e');
  FOREACH command IN ARRAY coalesce(commands, '{}') LOOP EXECUTE command; END LOOP;

  SELECT array_agg(format('DROP ROUTINE IF EXISTS %s CASCADE', p.oid::regprocedure))
    INTO commands
    FROM pg_proc p
    WHERE p.pronamespace = target
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid
        AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e');
  FOREACH command IN ARRAY coalesce(commands, '{}') LOOP EXECUTE command; END LOOP;

  SELECT array_agg(format('DROP TYPE IF EXISTS %I.%I CASCADE', n.nspname, t.typname))
    INTO commands
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    LEFT JOIN pg_class c ON c.oid = t.typrelid
    WHERE t.typnamespace = target
      AND (t.typtype IN ('e', 'd', 'r') OR c.relkind = 'c')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid
        AND d.classid = 'pg_type'::regclass AND d.deptype = 'e');
  FOREACH command IN ARRAY coalesce(commands, '{}') LOOP EXECUTE command; END LOOP;
END
$empty$;`;
}

/**
 * SQL added after the content of an archive. The commit is part of the file on
 * purpose: a stream cut in the middle never reaches it, and nothing is changed.
 *
 * The last run of the planned backups and exports is forgotten: it dates from the
 * archive, and one would start at once to catch up.
 */
export function commitRestoreSql(schema: string): string {
  const table = (name: string) =>
    quote(`${quote(schema, '"')}.${quote(name, '"')}`, "'");
  return `
DO $check$ BEGIN
  IF to_regclass(${table('users')}) IS NULL
    OR to_regclass(${table('_prisma_migrations')}) IS NULL THEN
    RAISE EXCEPTION 'This archive does not hold a Taskmaster database';
  END IF;
  IF to_regclass(${table('configs')}) IS NOT NULL THEN
    DELETE FROM ${quote(schema, '"')}.configs
      WHERE starts_with(key, ${quote(LAST_SLOT_PREFIX, "'")});
  END IF;
END $check$;
COMMIT;
`;
}
