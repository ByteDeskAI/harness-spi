import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '../worker/worker-types';

const migrations = ['0001_init', '0002_registry_ecosystem'].map((name) =>
  readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8'),
);

function bindValue(value: unknown): SQLInputValue {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value;
  throw new TypeError('Expected a registry string, number or null');
}

class RegistryStatement implements D1PreparedStatementLike {
  constructor(
    private readonly query: StatementSync,
    private readonly args: SQLInputValue[] = [],
  ) {}

  bind(...values: unknown[]): RegistryStatement {
    return new RegistryStatement(this.query, values.map(bindValue));
  }

  async first<T>(column?: string): Promise<T | null> {
    const row = this.query.get(...this.args);
    if (!row) return null;
    // SQLite returns column maps. As in D1, the caller specifies the SQL projection.
    return (column ? row[column] ?? null : row) as T | null;
  }

  async all<T>(): Promise<D1ResultLike<T>> {
    return { success: true, results: this.query.all(...this.args) as T[] };
  }

  async run<T>(): Promise<D1ResultLike<T>> {
    this.query.run(...this.args);
    return { success: true, results: [] };
  }
}

/** Execute registry SQL against the actual schema and FTS index in a fresh database per test. */
export class RegistryDb implements D1DatabaseLike {
  readonly sql = new DatabaseSync(':memory:');

  constructor() {
    for (const sql of migrations) this.sql.exec(sql);
  }

  prepare(query: string): RegistryStatement {
    return new RegistryStatement(this.sql.prepare(query));
  }

  async batch<T>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
    this.sql.exec('BEGIN');
    try {
      const results: D1ResultLike<T>[] = [];
      for (const statement of statements) results.push(await statement.all<T>());
      this.sql.exec('COMMIT');
      return results;
    } catch (error) {
      this.sql.exec('ROLLBACK');
      throw error;
    }
  }
}
