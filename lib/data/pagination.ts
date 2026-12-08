export async function readAllPages<T>(load:(start:number,end:number) => PromiseLike<{ data:T[] | null; error:{ message:string } | null }>, label:string): Promise<T[]> {
  const rows:T[] = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data,error } = await load(offset,offset + pageSize - 1)
    if (error) throw new Error(`Failed to read ${label}: ${error.message}`)
    rows.push(...(data || []))
    if (!data || data.length < pageSize) return rows
  }
}
