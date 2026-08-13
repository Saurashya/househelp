import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

/**
 * Next renders and proxies. It holds no business rules — the moment a booking rule
 * lives in a React Server Component, you have two backends (§2).
 *
 * API_INTERNAL_URL points at the Docker service name so server-side calls never
 * leave the host; browser calls use the public origin with credentials: 'include'.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`API ${status}: ${body}`);
    this.name = 'ApiError';
  }
}

export async function apiServer<T>(path: string, init?: RequestInit): Promise<T> {
  const jar = await cookies();
  const res = await fetch(`${API_INTERNAL_URL}${path}`, {
    ...init,
    headers: { ...init?.headers, cookie: jar.toString() },
    cache: 'no-store',
  });

  if (res.status === 401) redirect('/login');
  if (!res.ok) throw new ApiError(res.status, await res.text());
  return res.json() as Promise<T>;
}
