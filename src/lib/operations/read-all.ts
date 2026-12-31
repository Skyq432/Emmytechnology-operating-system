const PAGE = 1000;

/**
 * Supabase returns at most 1,000 rows per read and says nothing about the rest, so a total
 * worked out from one read quietly goes wrong once a table grows. This reads every page.
 * The query must have a fixed order (for example by id).
 */
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}
