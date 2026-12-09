import { FormEvent, useEffect, useState } from 'react';

export type Row = Record<string, any>;
export type User = { id: string; name: string; role: string; branch_id: string; branch_name?: string };

export function getToken() {
  return sessionStorage.getItem('t') || '';
}

export function isTokenExpired(token: string): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded));
    return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

const rawApiBase = (import.meta.env.VITE_API_BASE_URL || '/api').trim().replace(/\/$/, '');
export const API_BASE =
  /^https?:\/\//i.test(rawApiBase) && !/\/api$/i.test(rawApiBase)
    ? `${rawApiBase}/api`
    : rawApiBase;

function reportApiError(message: string) {
  window.dispatchEvent(new CustomEvent('api:error', { detail: message }));
}

function defaultHttpErrorMessage(status: number, rawText: string): string {
  if (status === 503) return 'Database service temporarily unavailable';
  if (status === 502 || status === 504 || (status === 500 && !rawText.trim())) {
    return 'API server is unavailable. Please ensure the backend service is running.';
  }
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status === 401) return 'Session expired. Please sign in again.';
  return 'Request failed';
}

export async function api(path: string, method = 'GET', body?: any) {
  const token = getToken();
  const isAuthPath = path === '/auth/login' || path === '/auth/logout';
  const controller = new AbortController();
  const timeoutMs = path === '/auth/login' ? 15000 : 30000;
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  let r: Response;
  try {
    r = await fetch(API_BASE + path, {
      method,
      signal: controller.signal,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    const message = error instanceof Error && error.name === 'AbortError'
      ? path === '/auth/login'
        ? 'Sign-in timed out. Please try again.'
        : 'Request timed out. Please try again.'
      : 'Network connection failed. Check that the server is running and try again.';
    if (!isAuthPath) reportApiError(message);
    throw new Error(message);
  } finally {
    window.clearTimeout(timeout);
  }

  const text = await r.text();
  let d: any = {};
  if (text) {
    try {
      d = JSON.parse(text);
    } catch {
      if (r.ok) {
        const error = new Error('The server returned an invalid response');
        if (!isAuthPath) reportApiError(error.message);
        throw error;
      }
    }
  }
  if (r.status === 401 && token) {
    const expiredMessage = d.error || 'Session expired. Please sign in again.';
    sessionStorage.removeItem('t');
    sessionStorage.removeItem('u');
    window.dispatchEvent(new CustomEvent('auth:expired', { detail: expiredMessage }));
  }
  if (!r.ok) {
    const message = d.error || defaultHttpErrorMessage(r.status, text);
    if (!isAuthPath && !(r.status === 401 && token)) {
      reportApiError(message);
    }
    throw new Error(message);
  }
  return d;
}

export const inr = (p: number) =>
  '₹' + (Number(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });

export const fd = (e: FormEvent) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget as HTMLFormElement)) as Row;
};

export const Chip = ({ s }: { s: string }) => (
  <span className={'chip ' + s}>{s}</span>
);

export const EmptyRow = ({ cols, msg }: { cols: number; msg: string }) => (
  <tr>
    <td colSpan={cols} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>
      {msg}
    </td>
  </tr>
);

export function useList(path: string) {
  const [rows, set] = useState<Row[]>([]);
  const load = (p = path) => api(p).then(set).catch(() => {});
  useEffect(() => {
    load();
  }, [path]);
  return [rows, load] as const;
}
