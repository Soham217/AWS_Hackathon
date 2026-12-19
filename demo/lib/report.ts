import { exitCodeFor, waitingOn } from './classify';
import type { Status } from './classify';

export interface Row {
  id: string;
  group: string;
  check: string;
  status: Status;
  detail: string;
}

export class Report {
  readonly rows: Row[] = [];
  private n = 0;

  add(group: string, check: string, status: Status, detail = ''): Row {
    const row = { id: String(++this.n).padStart(2, '0'), group, check, status, detail };
    this.rows.push(row);
    const line = `  ${row.id} ${status.padEnd(15)} ${check}${detail ? ` -- ${detail.split('\n')[0].slice(0, 160)}` : ''}`;
    console.log(line);
    return row;
  }

  has(status: Status): boolean {
    return this.rows.some((r) => r.status === status);
  }

  exitCode(): number {
    return exitCodeFor(this.rows.map((r) => r.status));
  }

  print(): void {
    const count = (s: string) => this.rows.filter((r) => r.status === s).length;
    const w = Math.max(10, ...this.rows.map((r) => r.check.length));
    console.log('\n==================== SafeHaven Aerial demo acceptance ====================');
    let group = '';
    for (const r of this.rows) {
      if (r.group !== group) {
        group = r.group;
        console.log(`\n[${group}]`);
      }
      console.log(`  ${r.id}  ${r.status.padEnd(15)} ${r.check.padEnd(w)}  ${r.detail.replace(/\s+/g, ' ').slice(0, 220)}`);
    }
    console.log(
      `\nPASS ${count('PASS')}   FAIL ${count('FAIL')}   BLOCKED(access) ${count('BLOCKED(access)')}   ` +
        `BLOCKED(input) ${count('BLOCKED(input)')}   WARN ${count('WARN')}   SKIP ${count('SKIP')}`,
    );
    for (const r of this.rows.filter((x) => x.status === 'BLOCKED(access)')) {
      console.log(`\nBLOCKED(access): "${r.check}" could not run because of account access, not because of the product.`);
      console.log(`  Waiting on: ${waitingOn(r.detail)}`);
      console.log(`  Exact error: ${r.detail}`);
    }
    for (const r of this.rows.filter((x) => x.status === 'BLOCKED(input)')) {
      console.log(`\nBLOCKED(input): "${r.check}" needs something that has not been supplied yet.`);
      console.log(`  ${r.detail}`);
    }
    for (const r of this.rows.filter((x) => x.status === 'FAIL')) {
      console.log(`\nFAIL(behaviour): "${r.check}"\n  ${r.detail}`);
    }
    const code = this.exitCode();
    console.log(
      code === 0
        ? '\nRESULT: all checks that ran passed (see WARN and SKIP lines for anything not asserted).'
        : code === 1
          ? '\nRESULT: FAIL. At least one behaviour check failed.'
          : '\nRESULT: BLOCKED. Nothing failed, but some checks could not run (see above). This is NOT a pass.',
    );
  }
}
