import { Injectable } from '@angular/core';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) {
    super(message);
  }
}

/**
 * Thin fetch wrapper for the TaskFlow API (Vercel Functions under /api).
 * The session lives in an HttpOnly cookie the browser sends automatically; page code never sees it.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  async request<T>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
    const isRaw = body instanceof Blob;
    let res: Response;
    try {
      res = await fetch(`/api/${path}`, {
        method,
        credentials: 'same-origin',
        headers: {
          // Custom header: part of the server's CSRF defence.
          'X-Requested-With': 'taskflow',
          ...(body !== undefined && !isRaw ? { 'Content-Type': 'application/json' } : {}),
          ...(isRaw ? { 'Content-Type': (body as Blob).type } : {})
        },
        body: body === undefined ? undefined : isRaw ? (body as Blob) : JSON.stringify(body),
        ...init
      });
    } catch {
      throw new ApiError(0, 'You appear to be offline. Check your connection and try again.');
    }
    let data: Record<string, unknown> = {};
    try {
      data = await res.json();
    } catch {
      /* empty or non-JSON body */
    }
    if (!res.ok) {
      const message = typeof data['error'] === 'string' ? data['error'] : `Request failed (${res.status}).`;
      throw new ApiError(res.status, message, data);
    }
    return data as T;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }
  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body ?? {});
  }
  put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', path, body);
  }
  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }
}
