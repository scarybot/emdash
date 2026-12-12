import { openFixture } from '@tooling/utils/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { tasks } from '@core/services/app-db/node/schema';

it('preserves existing tasks and saves task access separately for host and container', async () => {
  const fixture = await openFixture('pre-0047');
  try {
    const rows = fixture.db.select().from(tasks).all();
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((row) => row.access === null)).toBe(true);
    for (const [i, preset] of ['staging', null].entries()) {
      fixture.db
        .update(tasks)
        .set({ access: { version: '1', preset } })
        .where(eq(tasks.id, rows[i].id))
        .run();
    }
    const read = (id: string) =>
      fixture.db.select().from(tasks).where(eq(tasks.id, id)).get()?.access;
    expect(read(rows[0].id)).toEqual({ version: '1', preset: 'staging' });
    expect(read(rows[1].id)).toEqual({ version: '1', preset: null });
  } finally {
    fixture.close();
  }
});
