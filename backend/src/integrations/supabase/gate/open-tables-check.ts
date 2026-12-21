/**
 * EXTERNAL-BACKEND-PLAN section 3, "As it runs": the last statement of every change. A table or view browsers reach
 * without its rows being checked raises an error, so Postgres takes the whole change back. It reads the result, not
 * the SQL, so it holds whatever our reading of the SQL missed.
 */
export const OPEN_TABLES_ERROR = 'orngpages_open_tables';

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

/**
 * `known`: what was open before, made by the owner or another tool. This change isn't stopped for it (one that closes
 * it must get through); publishing is.
 */
export function withOpenTablesCheck(sql: string, known: string[]): string {
  const except = known.length > 0 ? `and c.relname not in (${known.map(literal).join(', ')})` : '';
  return `${closed(sql)}

-- Added by the platform: nothing browsers can reach is left without access rules.
do $orngpages_check$
declare open_tables text;
begin
  select string_agg(c.relname, ', ' order by c.relname) into open_tables
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p', 'v', 'm', 'f')
    ${except}
    and not exists (
      select 1 from pg_catalog.pg_depend d
      where d.classid = 'pg_catalog.pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
    and exists (
      select 1 from (values ('anon'), ('authenticated')) r(name)
      where pg_catalog.has_table_privilege(r.name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
         or pg_catalog.has_any_column_privilege(r.name, c.oid, 'SELECT, INSERT, UPDATE'))
    and case
      when c.relkind in ('r', 'p') then not c.relrowsecurity
      when c.relkind = 'v' then not coalesce((
        select bool_or(o.option_value in ('true', 'on', '1', 'yes'))
        from pg_catalog.pg_options_to_table(c.reloptions) o
        where o.option_name = 'security_invoker'), false)
      else true
    end;
  if open_tables is not null then
    raise exception '${OPEN_TABLES_ERROR}: %', open_tables;
  end if;
end
$orngpages_check$;
`;
}

/** The change ends in a semicolon on a line of its own, so a comment at its end can't swallow ours. */
const closed = (sql: string) => `${sql.trimEnd()}\n;`;

/** The tables a refused change would have left open; null when it failed for another reason. */
export function openTablesFrom(message: string): string | null {
  return new RegExp(`${OPEN_TABLES_ERROR}: ([^\\n]+)`).exec(message)?.[1]?.trim() ?? null;
}
