export interface PaginationParams {
  page: number;
  pageSize: number;
  search?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function normalizePagination(
  query: { page?: string | number; pageSize?: string | number; search?: string },
  defaultPageSize = 20,
  maxPageSize = 200,
): PaginationParams {
  const rawPage = Number(query.page ?? 1);
  const rawSize = Number(query.pageSize ?? defaultPageSize);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize >= 1
      ? Math.min(Math.floor(rawSize), maxPageSize)
      : defaultPageSize;
  const search = query.search?.trim() ? query.search.trim() : undefined;
  return { page, pageSize, search };
}

export function buildPaginatedResult<T>(
  items: T[],
  total: number,
  params: PaginationParams,
): PaginatedResult<T> {
  return {
    items,
    total,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(total / params.pageSize)),
  };
}
