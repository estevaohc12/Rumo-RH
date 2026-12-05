import type { AuthSessionContext } from '@rumo-rh/shared';

const API_BASE_URL = (
  (import.meta.env['VITE_API_BASE_URL'] as string | undefined) || ''
).replace(/\/$/, '');

function buildAuthHeaders(
  session: AuthSessionContext,
  accessToken?: string | null
): Record<string, string> {
  if (accessToken) {
    return {
      Authorization: `Bearer ${accessToken}`,
    };
  }
  return {
    'x-auth-user-id': session.userId,
    'x-auth-role': session.role,
    'x-auth-aal': session.aal,
    ...(session.sectorId ? { 'x-auth-sector-id': session.sectorId } : {}),
  };
}

export async function apiGet<T>(
  path: string,
  session: AuthSessionContext,
  accessToken?: string | null
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'GET',
    headers: buildAuthHeaders(session, accessToken),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { message?: string; error?: string }).message ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function apiPost<T>(
  path: string,
  session: AuthSessionContext,
  body: Record<string, unknown>,
  accessToken?: string | null
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(session, accessToken),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { message?: string; error?: string }).message ??
        (err as { error?: string }).error ??
        `HTTP ${res.status}`
    );
  }
  return (await res.json()) as T;
}

export async function apiUploadFormData<T>(
  path: string,
  session: AuthSessionContext,
  formData: FormData,
  accessToken?: string | null
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: buildAuthHeaders(session, accessToken),
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { message?: string; error?: string }).message ??
        (err as { error?: string }).error ??
        `HTTP ${res.status}`
    );
  }
  return (await res.json()) as T;
}

export async function apiDownloadReport(
  session: AuthSessionContext,
  body: Record<string, unknown>,
  accessToken?: string | null
): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(`${API_BASE_URL}/api/reports/export`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(session, accessToken),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { message?: string; error?: string }).message ?? `HTTP ${res.status}`);
  }
  const disp = res.headers.get('content-disposition') ?? '';
  const match = disp.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? 'relatorio_rumo_rh';
  return { blob: await res.blob(), filename };
}
