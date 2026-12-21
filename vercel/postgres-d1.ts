import pg, { type Pool, type PoolClient, type QueryResult } from "pg";

const utc = "(NOW() AT TIME ZONE 'UTC')";

export function translateSql(sql: string): string {
  let parameter = 0;
  sql = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\/|\?(\d*)/g, (part, index?: string) => {
    if (index === undefined) return part;
    const next = index ? Number(index) : parameter + 1;
    parameter = Math.max(parameter, next);
    return `$${next}`;
  });
  const append = (statement: string, clause: string) => statement.replace(/\s*;?\s*$/, ` ${clause}$&`);
  if (/^\s*INSERT OR IGNORE INTO\b/i.test(sql)) {
    sql = append(sql.replace(/INSERT OR IGNORE INTO/i, "INSERT INTO"), "ON CONFLICT DO NOTHING");
  }
  if (/^\s*INSERT OR REPLACE INTO\b/i.test(sql)) {
    const insert = sql.match(/^\s*INSERT OR REPLACE INTO engagement_comments\s*\(([\w,\s]+)\)\s*VALUES\b/i);
    if (!insert) throw new Error("Unsupported SQLite INSERT OR REPLACE");
    const keys = ["publication_id", "source", "id"];
    const set = insert[1].split(",").map((column) => column.trim()).filter((column) => !keys.includes(column))
      .map((column) => `${column} = EXCLUDED.${column}`).join(", ");
    sql = append(sql.replace(/INSERT OR REPLACE INTO/i, "INSERT INTO"), `ON CONFLICT (${keys.join(", ")}) ${set ? `DO UPDATE SET ${set}` : "DO NOTHING"}`);
  }
  return sql.replace(/\bdatetime\(\s*'now'\s*\)/gi, `to_char(${utc}, 'YYYY-MM-DD HH24:MI:SS')`)
    .replace(/\bdatetime\(\s*'now'\s*,\s*'-30 days'\s*\)/gi, `to_char(${utc} - INTERVAL '30 days', 'YYYY-MM-DD HH24:MI:SS')`)
    .replace(/\bstrftime\(\s*'%Y-%m-%d %H:%M:%f'\s*,\s*'now'\s*\)/gi, `to_char(${utc}, 'YYYY-MM-DD HH24:MI:SS.MS')`)
    .replace(/\bstrftime\(\s*'%Y-%m-%d %H:00:00'\s*,\s*'now'\s*,\s*'-23 hours'\s*\)/gi, `to_char(${utc} - INTERVAL '23 hours', 'YYYY-MM-DD HH24:00:00')`)
    .replace(/\bstrftime\(\s*'%Y-%m-%dT%H:00:00Z'\s*,\s*([^()]+?)\s*\)/gi, `to_char(CAST($1 AS TIMESTAMP), 'YYYY-MM-DD"T"HH24:00:00"Z"')`)
    .replace(/\bdate\(\s*'now'\s*,\s*'-13 days'\s*\)/gi, `to_char(${utc} - INTERVAL '13 days', 'YYYY-MM-DD')`)
    .replace(/\bdate\(\s*a\.created_at\s*\)/gi, "substring(a.created_at, 1, 10)")
    .replace(/\bunixepoch\(\s*\)/gi, "floor(extract(epoch FROM NOW()))::BIGINT")
    .replace(/\bunixepoch\(\s*a\.created_at\s*\)/gi, "floor(extract(epoch FROM CAST(a.created_at AS TIMESTAMP)))::BIGINT")
    .replace(/\bstrftime\(\s*'%H'\s*,\s*a\.created_at\s*\)/gi, "to_char(CAST(a.created_at AS TIMESTAMP), 'HH24')")
    .replace(/\bstrftime\(\s*'%H'\s*,\s*(\([\s\S]*?\))\s*,\s*'unixepoch'\s*\)/gi, "to_char(to_timestamp($1) AT TIME ZONE 'UTC', 'HH24')")
    .replace(/\bMIN\(\s*1\.0\s*,/gi, "LEAST(1.0,")
    .replace(/\bMAX\((floor\(extract\(epoch FROM NOW\(\)\)\)::BIGINT),/gi, "GREATEST($1,")
    .replace(/\binstr\(/gi, "strpos(");
}

function d1Result<T>(result: QueryResult, duration: number): D1Result<T> {
  const read = result.command === "SELECT";
  const changes = read ? 0 : result.rowCount ?? 0;
  return {
    results: result.rows as T[], success: true,
    meta: { duration, changes, changed_db: changes > 0, rows_written: changes, rows_read: read ? result.rows.length : 0, size_after: 0, last_row_id: 0 },
  };
}

const uniqueColumns: Record<string, string> = {
  users_email_key: ": users.email",
  queue_pending_post: ": queue.user_id, queue.post_id, queue.variant",
  usage_pkey: ": usage.id",
  posts_campaign_id_platform_key: ": posts.campaign_id, posts.platform",
  site_pages_kind_slug_key: ": site_pages.kind, site_pages.slug",
};

function d1Error(error: unknown): unknown {
  if (error instanceof pg.DatabaseError && error.code === "23505") {
    return new Error(`UNIQUE constraint failed${uniqueColumns[error.constraint ?? ""] ?? ""}`, { cause: error });
  }
  return error;
}

function bindValue(value: unknown): unknown {
  if (typeof value === "boolean") return Number(value);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  return value;
}

function d1Value(value: unknown): unknown {
  if (typeof value === "boolean") return Number(value);
  if (value instanceof Uint8Array) return Array.from(value);
  return value;
}

export async function inTransaction<T>(
  pool: Pick<Pool, "connect">, execute: (client: PoolClient) => Promise<T>,
  isolation: "SERIALIZABLE" | "READ COMMITTED" = "SERIALIZABLE",
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      const result = await execute(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { discard = true; }
      if (attempt >= 3 || !error || typeof error !== "object" || !("code" in error) || error.code !== "40001") throw error;
    } finally {
      client.release(discard);
    }
  }
}

export function createPostgresPool(connectionString: string): Pool {
  const url = new URL(connectionString);
  const sslMode = url.searchParams.get("sslmode");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (sslMode === "require") url.searchParams.delete("sslmode");
  const pool = new pg.Pool({
    connectionString: url.href,
    ssl: sslMode === "disable" ? false : sslMode === "require" || !local,
    max: 4, connectionTimeoutMillis: 5000, allowExitOnIdle: true,
    types: {
      getTypeParser: ((oid: number, format?: "text" | "binary") =>
        (oid === 20 || oid === 1700) && format !== "binary" ? Number : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
    },
  });
  pool.on("error", (error) => console.error("Idle Postgres connection failed", error.name));
  return pool;
}

export function postgresConnectionString(env: Record<string, string | undefined>): string | undefined {
  return env.POSTGRES_URL || env.POSTGRES_PRISMA_URL || env.DATABASE_URL || env.SUPABASE_DB_URL;
}

export function createPostgresD1(connectionString: string): D1Database {
  return createPostgresD1FromPool(createPostgresPool(connectionString));
}

export function createPostgresD1FromPool(pool: Pick<Pool, "query" | "connect">, ready?: () => Promise<void>): D1Database {
  class Statement {
    readonly sql: string;
    readonly values: unknown[];
    constructor(sql: string, values: unknown[] = []) {
      this.sql = sql;
      this.values = values;
    }
    bind(...values: unknown[]) { return new Statement(this.sql, values.map(bindValue)); }
    async execute<T>(connection: Pick<Pool, "query">, array = false) {
      try {
        const start = performance.now();
        const result: QueryResult = await connection.query({ text: this.sql, values: this.values, ...(array ? { rowMode: "array" } : {}) });
        result.rows = array ? result.rows.map((row: unknown[]) => row.map(d1Value))
          : result.rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, d1Value(value)])));
        return { result: d1Result<T>(result, performance.now() - start), columns: result.fields.map((field) => field.name) };
      } catch (error) {
        throw d1Error(error);
      }
    }
    async all<T = Record<string, unknown>>() {
      await ready?.();
      return (await this.execute<T>(pool)).result;
    }
    run<T = Record<string, unknown>>() { return this.all<T>(); }
    async first<T = unknown>(column?: string): Promise<T | null> {
      const row = (await this.all<Record<string, unknown>>()).results[0];
      if (!row) return null;
      if (column !== undefined && !Object.hasOwn(row, column)) throw new Error(`D1 column not found: ${column}`);
      return (column === undefined ? row : row[column]) as T;
    }
    raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
    raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
    async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[] | [string[], ...T[]]> {
      await ready?.();
      const { result, columns } = await this.execute<T>(pool, true);
      return options?.columnNames ? [columns, ...result.results] : result.results;
    }
  }
  const prepare = (sql: string) => new Statement(translateSql(sql));
  async function batch<T>(statements: D1PreparedStatement[]) {
    if (!statements.length) return [];
    await ready?.();
    return inTransaction(pool, async (client) => {
      const results: D1Result<T>[] = [];
      for (const statement of statements) {
        if (!(statement instanceof Statement)) throw new Error("Statement belongs to another database");
        results.push((await statement.execute<T>(client)).result);
      }
      return results;
    });
  }
  return {
    prepare, batch,
    async exec(sql) {
      await ready?.();
      const start = performance.now();
      const results = await pool.query(translateSql(sql));
      return { count: Array.isArray(results) ? results.length : 1, duration: performance.now() - start };
    },
    withSession: () => ({ prepare, batch, getBookmark: () => null }),
    async dump() { throw new Error("SQLite dump is not supported by the Postgres adapter"); },
  };
}
